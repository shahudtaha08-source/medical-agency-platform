import { ConfigService } from "@nestjs/config";
import {
  BadRequestException,
  NotFoundException,
  PayloadTooLargeException,
} from "@nestjs/common";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { STOCK_RECEIPT_MAX_BYTES } from "../../config/configuration";
import type { UploadedDocument } from "@prisma/client";
import { ReceiptDocumentService } from "../receipt-document.service";

/**
 * Private storage for uploaded supplier bills.
 *
 * These are real filesystem tests rather than mocked ones, because the whole
 * security value of this class lives in how it touches the disk: the random
 * filename, the refusal to accept a client-controlled path, and the guarantee
 * that a tampered storage key cannot escape the root. A mock would assert
 * nothing about any of that.
 *
 * Every test writes into a throwaway directory under the OS temp dir and removes
 * it afterwards, so the suite never depends on -- or damages -- the real
 * `storage/stock-receipts` directory used in development.
 */

/** Build a real ReceiptDocumentService pointed at a temporary root. */
function makeService(root: string, maxBytes = STOCK_RECEIPT_MAX_BYTES): ReceiptDocumentService {
  const config = {
    get: (key: string): unknown => {
      if (key === "stockReceipts.storageDir") return root;
      if (key === "stockReceipts.maxBytes") return maxBytes;
      return undefined;
    },
  } as unknown as ConfigService;
  // The OCR dependency is unused by the storage paths under test.
  return new ReceiptDocumentService(config, {} as never);
}

/** An UploadedDocument row as far as storage is concerned. */
function documentRow(overrides: Partial<UploadedDocument> = {}): UploadedDocument {
  return {
    id: 1,
    storageKey: "2026/does-not-matter.bin",
    originalName: "bill.txt",
    mimeType: "text/plain",
    sizeBytes: 3,
    checksumSha256: "",
    uploadedById: 1,
    createdAt: new Date(),
    ...overrides,
  } as UploadedDocument;
}

describe("ReceiptDocumentService", () => {
  let root: string;
  let service: ReceiptDocumentService;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "stock-receipt-docs-"));
    service = makeService(root);
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  describe("checksum", () => {
    it("is the SHA-256 hex digest of the bytes", () => {
      // Pinned so a change of algorithm cannot silently invalidate every stored
      // checksum in the database.
      expect(ReceiptDocumentService.checksum(Buffer.from("abc"))).toBe(
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      );
    });

    it("is stable for identical bytes and differs for different bytes", () => {
      expect(ReceiptDocumentService.checksum(Buffer.from("abc"))).toBe(
        ReceiptDocumentService.checksum(Buffer.from("abc")),
      );
      expect(ReceiptDocumentService.checksum(Buffer.from("abc"))).not.toBe(
        ReceiptDocumentService.checksum(Buffer.from("abd")),
      );
    });

    it("hashes binary bytes safely, including NUL", () => {
      expect(() => ReceiptDocumentService.checksum(Buffer.from([0, 1, 2, 0]))).not.toThrow();
    });
  });

  describe("store", () => {
    it("writes the bytes to disk under a random key and returns its metadata", async () => {
      const bytes = Buffer.from("SUPPLIER BILL\nTotal 100.00");
      const stored = await service.store({
        buffer: bytes,
        mimetype: "text/plain",
        originalname: "invoice.txt",
      });

      expect(stored.sizeBytes).toBe(bytes.length);
      expect(stored.originalName).toBe("invoice.txt");
      expect(stored.mimeType).toBe("text/plain");
      expect(stored.checksumSha256).toBe(ReceiptDocumentService.checksum(bytes));

      // The bytes really are on disk, and the key is what says where.
      const onDisk = await fs.readFile(path.join(root, stored.storageKey));
      expect(onDisk.equals(bytes)).toBe(true);
    });

    it("never uses the client filename in the stored key", async () => {
      // The single most important property here: a client-supplied name must
      // never influence the path, or an upload could traverse out of the root or
      // clobber an existing bill.
      const stored = await service.store({
        buffer: Buffer.from("x"),
        mimetype: "text/plain",
        originalname: "../../../../etc/passwd",
      });

      expect(stored.storageKey).not.toContain("..");
      expect(stored.storageKey).not.toContain("passwd");
      expect(stored.storageKey).not.toContain("etc");
      // The name is still recorded, but as metadata only.
      expect(stored.originalName).toBe("../../../../etc/passwd");
    });

    it("gives every upload a distinct key, so a re-upload never overwrites", async () => {
      const first = await service.store({
        buffer: Buffer.from("one"),
        mimetype: "text/plain",
        originalname: "a.txt",
      });
      const second = await service.store({
        buffer: Buffer.from("two"),
        mimetype: "text/plain",
        originalname: "a.txt",
      });

      expect(first.storageKey).not.toBe(second.storageKey);
      expect((await fs.readFile(path.join(root, first.storageKey))).toString()).toBe("one");
      expect((await fs.readFile(path.join(root, second.storageKey))).toString()).toBe("two");
    });

    it("rejects an empty upload before writing anything", async () => {
      await expect(
        service.store({ buffer: Buffer.alloc(0), mimetype: "text/plain", originalname: "e.txt" }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Nothing was created, so the root is still empty.
      expect(await fs.readdir(root)).toEqual([]);
    });

    it("rejects an upload over the configured limit", async () => {
      const small = makeService(root, 4);
      await expect(
        small.store({
          buffer: Buffer.from("far too long"),
          mimetype: "text/plain",
          originalname: "big.txt",
        }),
      ).rejects.toBeInstanceOf(PayloadTooLargeException);
      expect(await fs.readdir(root)).toEqual([]);
    });

    it("accepts a file exactly at the limit", async () => {
      // The boundary is inclusive; an off-by-one here would reject a legitimate
      // bill of precisely the configured size.
      const exact = makeService(root, 4);
      const stored = await exact.store({
        buffer: Buffer.from("abcd"),
        mimetype: "text/plain",
        originalname: "exact.txt",
      });
      expect(stored.sizeBytes).toBe(4);
    });

    it("falls back to safe defaults for a missing name and mime type", async () => {
      const stored = await service.store({
        buffer: Buffer.from("x"),
        mimetype: "",
        originalname: "",
      });
      expect(stored.originalName).toBe("bill");
      expect(stored.mimeType).toBe("application/octet-stream");
    });
  });

  describe("readFor", () => {
    it("returns the exact bytes that were stored", async () => {
      const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
      const stored = await service.store({
        buffer: bytes,
        mimetype: "application/pdf",
        originalname: "bill.pdf",
      });

      const read = await service.readFor(documentRow({ storageKey: stored.storageKey }));
      expect(read.equals(bytes)).toBe(true);
    });

    it("refuses a tampered key that would escape the storage root", async () => {
      // This is the arbitrary-file-read guard. A database row that had been
      // edited to point at `../../../../etc/passwd` must not become a file read.
      await expect(
        service.readFor(
          documentRow({ storageKey: path.join("..", "..", "..", "etc", "passwd") }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("refuses an absolute key outside the root", async () => {
      await expect(
        service.readFor(documentRow({ storageKey: path.resolve(os.tmpdir(), "elsewhere.bin") })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("throws NotFound when the row points at bytes that are gone", async () => {
      // A missing file is a 404, not a 500: the reference is broken, and the
      // caller should be told the document is unavailable.
      await expect(
        service.readFor(documentRow({ storageKey: "2026/missing.bin" })),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("remove", () => {
    it("deletes the stored bytes", async () => {
      const stored = await service.store({
        buffer: Buffer.from("x"),
        mimetype: "text/plain",
        originalname: "a.txt",
      });
      await service.remove(stored.storageKey);
      await expect(
        service.readFor(documentRow({ storageKey: stored.storageKey })),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("is a no-op when the file is already gone", async () => {
      // Cleanup runs on failure paths, so it must not throw and mask the real
      // error it is cleaning up after.
      await expect(service.remove("2026/never-existed.bin")).resolves.toBeUndefined();
    });

    it("refuses to delete a key outside the root", async () => {
      await expect(service.remove(path.join("..", "..", "victim.bin"))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe("verifyIntegrity", () => {
    it("reports true when the stored bytes still match the recorded checksum", async () => {
      const bytes = Buffer.from("untampered");
      const stored = await service.store({
        buffer: bytes,
        mimetype: "text/plain",
        originalname: "a.txt",
      });
      const row = documentRow({ storageKey: stored.storageKey, checksumSha256: stored.checksumSha256 });
      await expect(service.verifyIntegrity(row)).resolves.toBe(true);
    });

    it("reports false when the bytes on disk were swapped", async () => {
      // Tamper evidence: a silently replaced file must be visible on the
      // review screen rather than trusted.
      const stored = await service.store({
        buffer: Buffer.from("original"),
        mimetype: "text/plain",
        originalname: "a.txt",
      });
      await fs.writeFile(path.join(root, stored.storageKey), "replaced");
      const row = documentRow({ storageKey: stored.storageKey, checksumSha256: stored.checksumSha256 });
      await expect(service.verifyIntegrity(row)).resolves.toBe(false);
    });

    it("reports false, not a throw, when the file is missing", async () => {
      // Integrity checking is advisory; a missing file must not crash the read of
      // an otherwise fine receipt.
      await expect(
        service.verifyIntegrity(
          documentRow({ storageKey: "2026/gone.bin", checksumSha256: "deadbeef" }),
        ),
      ).resolves.toBe(false);
    });
  });
});
