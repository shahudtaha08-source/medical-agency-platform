import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { BillOcrService } from "./bill-ocr.service";
import { STOCK_RECEIPT_MAX_BYTES } from "../config/configuration";
import type { UploadedDocument } from "@prisma/client";

/**
 * Private storage for the ORIGINAL supplier bill (Phase 6, Phase 1).
 *
 * WHY DISK AND NOT THE DATABASE: a scanned bill is a few hundred KB of opaque
 * bytes. Storing it as a bytea column would bloat every backup, every
 * `SELECT *` on the receipts table, and the Prisma client, for no query benefit
 * -- nothing ever queries the bytes. Disk keeps the rows small and makes the
 * file directly viewable by staff.
 *
 * SECURITY (the important part):
 *   1. The storage root is NOT a static asset root. Nothing in the app serves
 *      it; the only way to read a bill is
 *      `GET /api/stock-receipts/:id/document`, which is behind JwtAuthGuard +
 *      RolesGuard(STAFF/ADMIN) and re-checks that the caller may see the
 *      receipt. A customer can never reach these bytes.
 *   2. The on-disk name is a random UUID, NEVER the client's filename. Using
 *      the client's name would let an upload traverse out of the root
 *      (`../../.env`) or overwrite an existing bill.
 *   3. The stored key is verified to still resolve inside the storage root on
 *      every read, so a tampered database row cannot be used to read arbitrary
 *      files off the server.
 *
 * WRITE-AHEAD ORDERING: the bytes are written to disk BEFORE the receipt row is
 * committed, because the reverse order would leave a committed receipt pointing
 * at a file that does not exist -- a broken, unfixable reference. The cost of
 * this ordering is the opposite failure, a file with no row pointing at it, and
 * the caller (StockReceiptsService.createFromUpload) deletes that orphan when the
 * transaction throws.
 */
@Injectable()
export class ReceiptDocumentService {
  private readonly logger = new Logger(ReceiptDocumentService.name);
  private readonly root: string;
  private readonly maxBytes: number;
  private rootReady: Promise<void> | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly ocr: BillOcrService,
  ) {
    this.root = path.resolve(
      this.config.get<string>("stockReceipts.storageDir") ?? "storage/stock-receipts",
    );
    this.maxBytes = this.config.get<number>("stockReceipts.maxBytes") ?? STOCK_RECEIPT_MAX_BYTES;
  }

  /** Create the storage root lazily, once, and reject a path that escapes it. */
  private async ensureRoot(): Promise<void> {
    if (!this.rootReady) {
      this.rootReady = fs.mkdir(this.root, { recursive: true }).then(() => undefined);
    }
    return this.rootReady;
  }

  /** Absolute path for a storage key, guaranteed to stay inside the root. */
  private resolveKey(storageKey: string): string {
    const resolved = path.resolve(this.root, storageKey);
    const rootWithSep = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (resolved !== this.root && !resolved.startsWith(rootWithSep)) {
      // Only reachable if a stored key has been tampered with; refusing here is
      // what stops that from becoming an arbitrary-file read.
      throw new BadRequestException("Stored document key is invalid");
    }
    return resolved;
  }

  /** SHA-256 of the bytes -- tamper evidence and duplicate-document detection. */
  static checksum(buffer: Buffer): string {
    return createHash("sha256").update(buffer).digest("hex");
  }

  /**
   * Persist the uploaded bytes. Returns the metadata the caller writes onto the
   * UploadedDocument row. Throws before touching disk if the upload is empty or
   * over the configured limit.
   */
  async store(file: {
    buffer: Buffer;
    mimetype: string;
    originalname: string;
  }): Promise<{
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    storageKey: string;
    checksumSha256: string;
  }> {
    if (!file.buffer || file.buffer.length === 0) {
      throw new BadRequestException("The uploaded file is empty");
    }
    if (file.buffer.length > this.maxBytes) {
      throw new PayloadTooLargeException(
        `The bill is ${file.buffer.length} bytes; the limit is ${this.maxBytes} bytes`,
      );
    }

    await this.ensureRoot();

    // A random, unguessable name. The client's filename is kept as metadata
    // only and never contributes to the path.
    const storageKey = path.join(
      new Date().getUTCFullYear().toString(),
      `${randomUUID()}.bin`,
    );
    const absolute = this.resolveKey(storageKey);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, file.buffer, { flag: "wx" });

    return {
      originalName: (file.originalname || "bill").slice(0, 255),
      mimeType: (file.mimetype || "application/octet-stream").slice(0, 120),
      sizeBytes: file.buffer.length,
      storageKey,
      checksumSha256: ReceiptDocumentService.checksum(file.buffer),
    };
  }

  /**
   * Read the bytes for a known UploadedDocument row.
   *
   * The caller is responsible for having already checked that the document
   * belongs to a receipt the requester may see -- this method only maps a stored
   * key back to bytes.
   */
  async readFor(document: UploadedDocument): Promise<Buffer> {
    const absolute = this.resolveKey(document.storageKey);
    try {
      return await fs.readFile(absolute);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.logger.error(
          `Bill file is missing on disk for document ${document.id} (key ${document.storageKey})`,
        );
        throw new NotFoundException(
          "The uploaded bill file is no longer available on the server",
        );
      }
      throw error;
    }
  }

  /** Remove the bytes. Called when an upload fails after the bytes were written. */
  async remove(storageKey: string): Promise<void> {
    // Resolved BEFORE the try on purpose. A key that escapes the root is a
    // security violation and must surface as an error; it must not be swallowed
    // by the same catch that tolerates an already-deleted file, or a traversal
    // attempt would look like a successful no-op.
    const absolute = this.resolveKey(storageKey);
    try {
      await fs.unlink(absolute);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        // An undeletable file must never mask the database failure that
        // triggered this cleanup; it is logged instead.
        this.logger.warn(
          `Could not delete bill file ${storageKey}: ${(error as Error).message}`,
        );
      }
    }
  }

  /**
   * Verify the stored bytes still match the recorded checksum. Surfaced on the
   * receipt detail screen so a silently swapped file is visible rather than
   * trusted.
   */
  async verifyIntegrity(document: UploadedDocument): Promise<boolean> {
    try {
      const buffer = await this.readFor(document);
      return ReceiptDocumentService.checksum(buffer) === document.checksumSha256;
    } catch {
      return false;
    }
  }

  /** The OCR service bound to this module, exposed for the receipts service. */
  get ocrService(): BillOcrService {
    return this.ocr;
  }
}
