import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  MovementType,
  ReceiptAuditAction,
  ReceiptItemMatchStatus,
  ReceiptStatus,
  Role,
} from "@prisma/client";
import { StockReceiptsService } from "../stock-receipts.service";
import type { PrismaService } from "../../prisma/prisma.service";

/**
 * Stock receipts orchestration tests.
 *
 * These exercise the parts of the service that are about SAFETY, not parsing:
 *
 *   - only the owner may approve, and a customer may never read a bill;
 *   - the approval transaction is all-or-nothing (no APPROVED receipt with
 *     partial stock, and no stock at all when a line fails);
 *   - submit/approve/reject claim the receipt with a CONDITIONAL update, so two
 *     concurrent requests cannot both win (and cannot both post stock);
 *   - a reviewed correction never destroys the immutable extracted values, so
 *     the machine's original claim stays auditable.
 *
 * Prisma is replaced by a small in-memory store that implements exactly the
 * calls these paths make. `$transaction` really does snapshot and roll back, so
 * the atomicity assertions below are meaningful rather than tautological.
 */

type Row = Record<string, unknown>;

const STAFF = { id: 10, email: "staff@example.com", role: Role.STAFF } as never;
const OWNER = { id: 1, email: "owner@example.com", role: Role.ADMIN } as never;
const CUSTOMER = { id: 99, email: "buyer@example.com", role: Role.CUSTOMER } as never;

const FUTURE = new Date("2030-01-01T00:00:00.000Z");
const FAR_FUTURE = new Date("2031-01-01T00:00:00.000Z");

/** A line that satisfies every blocking validation rule. */
function goodLine(over: Row = {}): Row {
  return {
    id: 1,
    receiptId: 1,
    lineNumber: 1,
    medicineId: 100,
    matchStatus: ReceiptItemMatchStatus.MATCHED,
    matchReason: "exact",
    productName: "Dolo 650",
    quantity: 10,
    freeQuantity: 2,
    batchNumber: "BATCH-A",
    mfgDate: new Date("2026-01-01T00:00:00.000Z"),
    expiryDate: FAR_FUTURE,
    mrp: 18,
    purchaseRate: 13.5,
    sellingPrice: 17,
    discountPercent: null,
    taxRate: null,
    taxAmount: null,
    lineTotal: 135,
    isManual: false,
    fieldConfidence: null,
    inventoryBatchId: null,
    quantityBefore: null,
    quantityAfter: null,
    extractedProductName: "Dolo 650",
    extractedQuantity: 10,
    extractedBatchNumber: "BATCH-A",
    extractedMfgDate: new Date("2026-01-01T00:00:00.000Z"),
    extractedExpiryDate: FAR_FUTURE,
    extractedMrp: 18,
    extractedPurchaseRate: 13.5,
    extractedLineTotal: 135,
    extractedRawLine: "Dolo 650 10 BATCH-A 18 13.5 135",
    ...over,
  };
}

function goodReceipt(over: Row = {}): Row {
  return {
    id: 1,
    receiptNumber: "SR/2026-27/000001",
    financialYear: "2026-27",
    status: ReceiptStatus.REVIEW_REQUIRED,
    documentId: null,
    duplicateKey: "5:INV1",
    supplierId: 5,
    supplierName: "Sunrise Pharma",
    supplierGstin: null,
    invoiceNumber: "INV-1",
    invoiceDate: new Date("2026-09-01T00:00:00.000Z"),
    subtotal: null,
    taxTotal: null,
    grandTotal: null,
    extractionProvider: "TEXT",
    extractionConfidence: null,
    extractionError: null,
    extractionRaw: null,
    uploadedById: 10,
    uploadedByEmail: "staff@example.com",
    reviewedById: null,
    reviewedByEmail: null,
    reviewedAt: null,
    submittedAt: null,
    decidedById: null,
    decidedByEmail: null,
    decidedAt: null,
    inventoryPostedAt: null,
    rejectionReason: null,
    document: null,
    supplier: { id: 5, name: "Sunrise Pharma" },
    items: [goodLine()],
    createdAt: new Date("2026-09-01T00:00:00.000Z"),
    updatedAt: new Date("2026-09-01T00:00:00.000Z"),
    ...over,
  };
}

/**
 * In-memory stand-in for PrismaService covering the calls under test.
 * Every model is a plain array; `$transaction` snapshots and restores it.
 */
class FakePrisma {
  receipts: Row[] = [];
  items: Row[] = [];
  audits: Row[] = [];
  medicines: Row[] = [];
  suppliers: Row[] = [];
  batches: Row[] = [];
  movements: Row[] = [];
  documents: Row[] = [];
  sequences = new Map<string, number>();
  lockedBatchIds: number[] = [];
  /** Set to make the next stockMovement.create throw, simulating a mid-post failure. */
  failMovementInsert = false;
  private nextId = 1000;

  private id(): number {
    return this.nextId++;
  }

  private snapshot() {
    return JSON.stringify({
      receipts: this.receipts,
      items: this.items,
      audits: this.audits,
      medicines: this.medicines,
      suppliers: this.suppliers,
      batches: this.batches,
      movements: this.movements,
      documents: this.documents,
      sequences: [...this.sequences],
    });
  }

  private restore(snapshot: string) {
    const s = JSON.parse(snapshot) as {
      receipts: Row[];
      items: Row[];
      audits: Row[];
      medicines: Row[];
      suppliers: Row[];
      batches: Row[];
      movements: Row[];
      documents: Row[];
      sequences: [string, number][];
    };
    this.receipts = s.receipts;
    this.items = s.items;
    this.audits = s.audits;
    this.medicines = s.medicines;
    this.suppliers = s.suppliers;
    this.batches = s.batches;
    this.movements = s.movements;
    this.documents = s.documents;
    this.sequences = new Map(s.sequences);
  }

  /** Apply a Prisma `data` patch, honouring `{ increment: n }`. */
  private apply(row: Row, data: Row): void {
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      if (key === "supplier" && typeof value === "object" && value !== null) {
        const connect = (value as { connect?: { id: number } }).connect;
        if (connect) {
          row.supplierId = connect.id;
          row.supplier = this.suppliers.find((s) => s.id === connect.id) ?? null;
        }
        continue;
      }
      if (value && typeof value === "object" && "increment" in (value as Row)) {
        row[key] = Number(row[key] ?? 0) + Number((value as { increment: number }).increment);
        continue;
      }
      row[key] = value;
    }
  }

  readonly stockReceipt = {
    findUnique: async ({ where, include }: { where: { id: number }; include?: Row }) => {
      const row = this.receipts.find((r) => r.id === where.id);
      if (!row) return null;
      if (!include) return { ...row };
      const out: Row = { ...row };
      if (include.items) {
        out.items = this.items
          .filter((i) => i.receiptId === where.id)
          .sort((a, b) => Number(a.lineNumber) - Number(b.lineNumber))
          .map((i) => ({ ...i }));
      }
      if (include.document) out.document = this.documents.find((d) => d.id === row.documentId) ?? null;
      if (include.supplier) out.supplier = this.suppliers.find((s) => s.id === row.supplierId) ?? null;
      return out;
    },
    findFirst: async ({ where }: { where: Row }) => {
      const hit = this.receipts.find((r) => {
        if (where.duplicateKey != null && r.duplicateKey !== where.duplicateKey) return false;
        const notId = (where.id as { not?: number } | undefined)?.not;
        if (notId != null && r.id === notId) return false;
        return true;
      });
      return hit ? { id: hit.id, receiptNumber: hit.receiptNumber, status: hit.status } : null;
    },
    findMany: async () => this.receipts.map((r) => ({ ...r })),
    count: async () => this.receipts.length,
    create: async ({ data }: { data: Row }) => {
      // Mirrors the UNIQUE duplicateKey constraint, which is what makes a
      // repeated supplier + invoice number a hard failure at creation time.
      if (data.duplicateKey != null && this.receipts.some((r) => r.duplicateKey === data.duplicateKey)) {
        throw new Error("Unique constraint failed on the fields: (`duplicateKey`)");
      }
      const row: Row = { id: this.id(), ...data };
      this.receipts.push(row);
      return { ...row };
    },
    update: async ({ where, data }: { where: { id: number }; data: Row }) => {
      const row = this.receipts.find((r) => r.id === where.id);
      if (!row) throw new Error(`No receipt ${where.id}`);
      this.apply(row, data);
      return { ...row };
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      let count = 0;
      for (const row of this.receipts) {
        if (where.id != null && row.id !== where.id) continue;
        if (where.status != null && row.status !== where.status) continue;
        this.apply(row, data);
        count += 1;
      }
      return { count };
    },
  };

  readonly stockReceiptItem = {
    findMany: async ({ where }: { where: Row }) =>
      this.items
        .filter((i) => i.receiptId === where.receiptId)
        .sort((a, b) => Number(a.lineNumber) - Number(b.lineNumber))
        .map((i) => ({ ...i })),
    findUnique: async ({ where }: { where: { id: number } }) => {
      const row = this.items.find((i) => i.id === where.id);
      if (!row) return null;
      const out: Row = { ...row };
      if (row.receiptId) {
        out.receipt = this.receipts.find((r) => r.id === row.receiptId) ?? null;
      }
      return out;
    },
    createMany: async ({ data }: { data: Row[] }) => {
      for (const d of data) this.items.push({ id: this.id(), ...d });
      return { count: data.length };
    },
    deleteMany: async ({ where }: { where: Row }) => {
      const before = this.items.length;
      this.items = this.items.filter((i) => i.receiptId !== where.receiptId);
      return { count: before - this.items.length };
    },
    update: async ({ where, data }: { where: { id: number }; data: Row }) => {
      const row = this.items.find((i) => i.id === where.id);
      if (!row) throw new Error(`No item ${where.id}`);
      this.apply(row, data);
      return { ...row };
    },
  };

  readonly stockReceiptAudit = {
    create: async ({ data }: { data: Row }) => {
      const row: Row = { id: this.id(), createdAt: new Date(), ...data };
      this.audits.push(row);
      return row;
    },
    findMany: async () => this.audits.map((a) => ({ ...a })),
  };

  readonly stockReceiptSequence = {
    upsert: async ({ where, create, update }: { where: Row; create: Row; update: Row }) => {
      const key = where.financialYear as string;
      if (!this.sequences.has(key)) {
        this.sequences.set(key, Number(create.lastSequence));
        return { lastSequence: Number(create.lastSequence) };
      }
      const next = this.sequences.get(key)! + Number((update.lastSequence as { increment: number }).increment);
      this.sequences.set(key, next);
      return { lastSequence: next };
    },
  };

  readonly uploadedDocument = {
    create: async ({ data }: { data: Row }) => {
      const row: Row = { id: this.id(), ...data };
      this.documents.push(row);
      return row;
    },
    findUnique: async ({ where }: { where: { id: number } }) => {
      const row = this.documents.find((d) => d.id === where.id);
      return row ? { ...row } : null;
    },
    findMany: async ({ select }: { select?: Row }) => {
      // The duplicate-document query selects nested receipts sharing a checksum.
      return this.documents.map((d) => ({
        receipts: this.receipts
          .filter((r) => r.documentId === d.id)
          .map((r) => ({ id: r.id, receiptNumber: r.receiptNumber })),
        ...(select ? {} : { id: d.id }),
      }));
    },
  };

  readonly medicine = {
    findMany: async ({ where }: { where: Row }) => {
      const ids = (where.id as { in?: number[] } | undefined)?.in;
      return this.medicines
        .filter((m) => (ids ? ids.includes(m.id as number) : true))
        .filter((m) => (where.isDiscontinued ? m.isDiscontinued === true : true))
        .map((m) => ({ id: m.id, isDiscontinued: m.isDiscontinued, mrp: m.mrp }));
    },
    findUnique: async ({ where }: { where: { id: number } }) => {
      const row = this.medicines.find((m) => m.id === where.id);
      return row ? { id: row.id, name: row.name, mrp: row.mrp } : null;
    },
  };

  readonly supplier = {
    findUnique: async ({ where }: { where: { id: number } }) => {
      const row = this.suppliers.find((s) => s.id === where.id);
      return row ? { id: row.id, name: row.name, gstin: row.gstin } : null;
    },
    findFirst: async ({ where }: { where: Row }) => {
      const row = this.suppliers.find((s) => s.name === where.name);
      return row ? { id: row.id, name: row.name, gstin: row.gstin } : null;
    },
  };

  readonly inventoryBatch = {
    findUnique: async ({ where }: { where: Record<string, { medicineId: number; batchNumber: string }> }) => {
      const key = Object.values(where)[0];
      const row = this.batches.find(
        (b) => b.medicineId === key.medicineId && b.batchNumber === key.batchNumber,
      );
      return row ? { id: row.id, quantity: row.quantity } : null;
    },
    create: async ({ data }: { data: Row }) => {
      const row: Row = { id: this.id(), ...data };
      this.batches.push(row);
      return { id: row.id };
    },
    update: async ({ where, data }: { where: { id: number }; data: Row }) => {
      const row = this.batches.find((b) => b.id === where.id);
      if (!row) throw new Error(`No batch ${where.id}`);
      this.apply(row, data);
      return { id: row.id };
    },
  };

  readonly stockMovement = {
    create: async ({ data }: { data: Row }) => {
      if (this.failMovementInsert) {
        throw new Error("simulated failure while writing the inward movement");
      }
      const row: Row = { id: this.id(), ...data };
      this.movements.push(row);
      return row;
    },
  };

  /** Tagged-template `$queryRaw` used for the SELECT ... FOR UPDATE row lock. */
  readonly $queryRaw = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join("?");
    const batchId = Number(values[0]);
    if (/for\s+update/i.test(sql)) this.lockedBatchIds.push(batchId);
    const row = this.batches.find((b) => b.id === batchId);
    return Promise.resolve(row ? [{ quantity: row.quantity }] : []);
  };

  readonly $transaction = async (fn: (tx: FakePrisma) => Promise<unknown>) => {
    const snapshot = this.snapshot();
    try {
      return await fn(this);
    } catch (error) {
      this.restore(snapshot);
      throw error;
    }
  };

  /** Seed a coherent, fully-validatable receipt. */
  seedReceipt(receipt: Row = goodReceipt(), lines: Row[] = [goodLine()]) {
    this.receipts = [receipt];
    this.items = lines.map((l) => ({ ...l, receiptId: receipt.id }));
    this.medicines = [{ id: 100, name: "Dolo 650", mrp: 18, isDiscontinued: false }];
    this.suppliers = [{ id: 5, name: "Sunrise Pharma", gstin: null }];
  }
}

function makeService(prisma: FakePrisma, ocrOverrides: Row = {}): StockReceiptsService {
  const ocr = {
    providerId: "TEXT",
    extract: jest.fn(async () => ({ lines: [], header: {} })),
    ...ocrOverrides,
  } as never;
  const documents = {
    verifyIntegrity: jest.fn(async () => true),
    readFor: jest.fn(async () => Buffer.from("bill")),
    store: jest.fn(async () => ({
      originalName: "bill.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
      storageKey: "2026/x.bin",
      checksumSha256: "abc",
    })),
    remove: jest.fn(async () => undefined),
  } as never;
  return new StockReceiptsService(prisma as unknown as PrismaService, ocr, documents);
}

describe("StockReceiptsService", () => {
  let prisma: FakePrisma;
  let service: StockReceiptsService;

  beforeEach(() => {
    prisma = new FakePrisma();
    service = makeService(prisma);
  });

  describe("approve — authorization", () => {
    it("refuses a STAFF account, and posts no stock", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));

      await expect(service.approve(1, STAFF)).rejects.toBeInstanceOf(ForbiddenException);

      // The refusal must happen before anything is written.
      expect(prisma.batches).toHaveLength(0);
      expect(prisma.movements).toHaveLength(0);
      expect(prisma.receipts[0].status).toBe(ReceiptStatus.PENDING_APPROVAL);
    });

    it("refuses a CUSTOMER account", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      await expect(service.approve(1, CUSTOMER)).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.movements).toHaveLength(0);
    });

    it("refuses a receipt that is not awaiting approval", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.REVIEW_REQUIRED }));
      await expect(service.approve(1, OWNER)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.movements).toHaveLength(0);
    });

    it("refuses to approve a receipt twice", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.APPROVED }));
      await expect(service.approve(1, OWNER)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("approve — the inventory write", () => {
    it("posts paid AND free quantity as sellable stock", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));

      const result = await service.approve(1, OWNER);

      // 10 paid + 2 free both become stock; only one INWARD movement is written.
      expect(result.posted).toHaveLength(1);
      expect(result.posted[0]).toMatchObject({
        lineNumber: 1,
        quantityBefore: 0,
        quantityAfter: 12,
        created: true,
      });
      expect(prisma.batches[0]).toMatchObject({
        medicineId: 100,
        batchNumber: "BATCH-A",
        quantity: 12,
        purchasePrice: 13.5,
        sellingPrice: 17,
        supplierId: 5,
      });
      expect(prisma.movements).toHaveLength(1);
      expect(prisma.movements[0]).toMatchObject({
        type: MovementType.INWARD,
        delta: 12,
        quantityBefore: 0,
        quantityAfter: 12,
        referenceNumber: "SR/2026-27/000001",
      });
      // The free/paid split is recorded for the audit trail.
      expect(String(prisma.movements[0].notes)).toContain("2 free");
    });

    it("records the posted batch and quantities on the line", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      const result = await service.approve(1, OWNER);
      const line = prisma.items[0];
      expect(line.inventoryBatchId).toBe(result.posted[0].inventoryBatchId);
      expect(line.quantityBefore).toBe(0);
      expect(line.quantityAfter).toBe(12);
    });

    it("flips the status and writes both audit entries", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      await service.approve(1, OWNER, "Checked against the bill");

      expect(prisma.receipts[0].status).toBe(ReceiptStatus.APPROVED);
      expect(prisma.receipts[0].decidedByEmail).toBe("owner@example.com");
      expect(prisma.receipts[0].inventoryPostedAt).toBeInstanceOf(Date);

      const actions = prisma.audits.map((a) => a.action);
      expect(actions).toContain(ReceiptAuditAction.APPROVED);
      expect(actions).toContain(ReceiptAuditAction.INVENTORY_POSTED);
    });

    it("tops up an existing batch under a row lock instead of creating a duplicate", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      prisma.batches = [
        { id: 500, medicineId: 100, batchNumber: "BATCH-A", quantity: 30, expiryDate: FUTURE },
      ];

      const result = await service.approve(1, OWNER);

      expect(prisma.batches).toHaveLength(1);
      expect(prisma.batches[0].quantity).toBe(42); // 30 + 12
      expect(result.posted[0]).toMatchObject({
        created: false,
        quantityBefore: 30,
        quantityAfter: 42,
        inventoryBatchId: 500,
      });
      // The row lock is what stops a concurrent approval losing the top-up.
      expect(prisma.lockedBatchIds).toEqual([500]);
    });

    it("refuses a receipt with blocking validation errors and posts nothing", async () => {
      // No selling price: a supplier bill never carries our retail price, so it
      // must be entered by a human before stock may be posted.
      prisma.seedReceipt(
        goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }),
        [goodLine({ sellingPrice: null })],
      );

      await expect(service.approve(1, OWNER)).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.batches).toHaveLength(0);
      expect(prisma.movements).toHaveLength(0);
      expect(prisma.receipts[0].status).toBe(ReceiptStatus.PENDING_APPROVAL);
    });

    it("reports the full issue list when approval is blocked", async () => {
      prisma.seedReceipt(
        goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }),
        [goodLine({ sellingPrice: null, expiryDate: null })],
      );

      await expect(service.approve(1, OWNER)).rejects.toMatchObject({
        response: expect.objectContaining({
          error: "RECEIPT_NOT_APPROVABLE",
          validation: expect.objectContaining({ canSubmit: false }),
        }),
      });
    });
  });

  describe("approve — atomicity", () => {
    it("rolls back the whole receipt when a line fails mid-post", async () => {
      // Two lines: the first posts, then the movement insert fails. Nothing may
      // survive — no APPROVED receipt, no batch, no movement.
      prisma.seedReceipt(
        goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }),
        [goodLine({ id: 1, lineNumber: 1 }), goodLine({ id: 2, lineNumber: 2, batchNumber: "BATCH-B" })],
      );
      prisma.failMovementInsert = true;

      await expect(service.approve(1, OWNER)).rejects.toThrow("simulated failure");

      expect(prisma.batches).toHaveLength(0);
      expect(prisma.movements).toHaveLength(0);
      expect(prisma.receipts[0].status).toBe(ReceiptStatus.PENDING_APPROVAL);
      expect(prisma.audits.filter((a) => a.action === ReceiptAuditAction.INVENTORY_POSTED)).toHaveLength(0);
    });

    it("aborts without posting when the receipt was already decided by someone else", async () => {
      // Simulates the race: this request read PENDING_APPROVAL, but another
      // approval committed first, so the conditional claim matches no row.
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      jest
        .spyOn(prisma.stockReceipt, "updateMany")
        .mockImplementationOnce(async () => ({ count: 0 }));

      await expect(service.approve(1, OWNER)).rejects.toBeInstanceOf(ConflictException);

      expect(prisma.batches).toHaveLength(0);
      expect(prisma.movements).toHaveLength(0);
      expect(prisma.receipts[0].status).toBe(ReceiptStatus.PENDING_APPROVAL);
    });

    it("claims the status with a conditional update, not a blind write", async () => {
      // The WHERE clause must carry the expected status; that is what makes the
      // claim safe. A plain `update({ where: { id } })` would let both racing
      // requests through.
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      const spy = jest.spyOn(prisma.stockReceipt, "updateMany");

      await service.approve(1, OWNER);

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 1, status: ReceiptStatus.PENDING_APPROVAL } }),
      );
    });
  });

  describe("submit", () => {
    it("moves a reviewed receipt to PENDING_APPROVAL and freezes it", async () => {
      prisma.seedReceipt();
      await service.submit(1, STAFF);

      const receipt = prisma.receipts[0];
      expect(receipt.status).toBe(ReceiptStatus.PENDING_APPROVAL);
      expect(receipt.submittedAt).toBeInstanceOf(Date);
      expect(receipt.reviewedByEmail).toBe("staff@example.com");
      expect(
        prisma.audits.some((a) => a.action === ReceiptAuditAction.SUBMITTED_FOR_APPROVAL),
      ).toBe(true);
    });

    it("refuses to submit a receipt with blocking errors and reports them", async () => {
      prisma.seedReceipt(goodReceipt(), [goodLine({ medicineId: null, matchStatus: ReceiptItemMatchStatus.UNMATCHED })]);

      await expect(service.submit(1, STAFF)).rejects.toMatchObject({
        response: expect.objectContaining({
          error: "RECEIPT_NOT_READY",
          validation: expect.objectContaining({ canSubmit: false }),
        }),
      });
      expect(prisma.receipts[0].status).toBe(ReceiptStatus.REVIEW_REQUIRED);
    });

    it("only one of two concurrent submits wins", async () => {
      prisma.seedReceipt();
      // The row leaves REVIEW_REQUIRED between this request's read and its
      // write, because a competing submit committed first. The conditional
      // update matches no row, so this caller is told the receipt is gone.
      jest.spyOn(prisma.stockReceipt, "updateMany").mockImplementationOnce(async () => {
        prisma.receipts[0].status = ReceiptStatus.PENDING_APPROVAL;
        return { count: 0 };
      });

      await expect(service.submit(1, STAFF)).rejects.toBeInstanceOf(ConflictException);
      expect(
        prisma.audits.some((a) => a.action === ReceiptAuditAction.SUBMITTED_FOR_APPROVAL),
      ).toBe(false);
    });

    it("refuses a second submit once the receipt is with the owner", async () => {
      prisma.seedReceipt();
      await service.submit(1, STAFF);
      await expect(service.submit(1, STAFF)).rejects.toBeInstanceOf(ConflictException);
      // One submission, one audit entry: no duplicate handover.
      expect(
        prisma.audits.filter((a) => a.action === ReceiptAuditAction.SUBMITTED_FOR_APPROVAL),
      ).toHaveLength(1);
    });

    it("records the acknowledged warnings in the audit payload", async () => {
      // A near-expiry batch is a WARNING, not an error: staff may knowingly
      // accept it, but the acknowledgement is recorded.
      const soon = new Date(Date.now() + 20 * 86_400_000);
      prisma.seedReceipt(goodReceipt(), [goodLine({ expiryDate: soon })]);

      await service.submit(1, STAFF);

      const audit = prisma.audits.find(
        (a) => a.action === ReceiptAuditAction.SUBMITTED_FOR_APPROVAL,
      );
      expect(String(audit?.note)).toContain("1 warning(s)");
    });
  });

  describe("reject", () => {
    it("records a reason and touches no inventory", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      await service.reject(1, OWNER, "Purchase rate looks wrong on line 2");

      expect(prisma.receipts[0].status).toBe(ReceiptStatus.REJECTED);
      expect(prisma.receipts[0].rejectionReason).toBe("Purchase rate looks wrong on line 2");
      expect(prisma.batches).toHaveLength(0);
      expect(prisma.movements).toHaveLength(0);
    });

    it("requires a reason, so staff know what to correct", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      await expect(service.reject(1, OWNER, "  ")).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.receipts[0].status).toBe(ReceiptStatus.PENDING_APPROVAL);
    });

    it("refuses a STAFF account", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      await expect(service.reject(1, STAFF, "no")).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("cannot race an approval into two decisions", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      jest
        .spyOn(prisma.stockReceipt, "updateMany")
        .mockImplementationOnce(async () => ({ count: 0 }));
      await expect(service.reject(1, OWNER, "wrong batch numbers")).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.receipts[0].status).toBe(ReceiptStatus.PENDING_APPROVAL);
      expect(prisma.audits).toHaveLength(0);
    });
  });

  describe("update (review corrections)", () => {
    it("fills an empty MRP from the Master Medicine so the line can be approved", async () => {
      prisma.seedReceipt();
      const [line] = prisma.items;
      // Start from a line with no reviewed MRP at all.
      line.mrp = null;

      await service.update(
        1,
        {
          items: [
            {
              lineNumber: 1,
              medicineId: 100,
              productName: "Dolo 650",
              quantity: 10,
              batchNumber: "BATCH-A",
              expiryDate: FAR_FUTURE.toISOString(),
              purchaseRate: 13.5,
              sellingPrice: 17,
            },
          ],
        },
        STAFF,
      );

      // MRP is required for approval, so choosing a medicine through the bulk
      // update path must leave the line in the same state as choosing it through
      // confirmLineMedicine.
      expect(String(prisma.items[0].mrp)).toBe("18");
    });

    it("never overwrites an MRP printed on the bill with the catalogue value", async () => {
      prisma.seedReceipt();

      await service.update(
        1,
        {
          items: [
            {
              lineNumber: 1,
              medicineId: 100,
              productName: "Dolo 650",
              quantity: 10,
              batchNumber: "BATCH-A",
              expiryDate: FAR_FUTURE.toISOString(),
              mrp: 21,
              purchaseRate: 13.5,
              sellingPrice: 24,
            },
          ],
        },
        STAFF,
      );

      // The bill says 21, the catalogue says 18. The bill's figure is kept, so
      // the discrepancy stays visible to the owner instead of being papered over.
      expect(String(prisma.items[0].mrp)).toBe("21");
    });

    it("keeps the machine's original extracted values after a correction", async () => {      prisma.seedReceipt();
      const [line] = prisma.items;

      await service.update(
        1,
        {
          items: [
            {
              lineNumber: 1,
              medicineId: 100,
              productName: "Dolo 650 (corrected name)",
              quantity: 10,
              batchNumber: "BATCH-A",
              expiryDate: FAR_FUTURE.toISOString(),
              mrp: 18,
              purchaseRate: 13.5,
              sellingPrice: 17,
            },
          ],
        },
        STAFF,
      );

      const after = prisma.items[0];
      // The human correction is stored...
      expect(after.productName).toBe("Dolo 650 (corrected name)");
      // ...and what the OCR actually claimed is still there beside it, so the
      // correction history stays auditable.
      expect(after.extractedProductName).toBe(line.extractedProductName);
      expect(String(after.extractedQuantity)).toBe("10");
      expect(after.extractedRawLine).toBe(line.extractedRawLine);
      // A line that came from OCR is not re-labelled as hand-typed.
      expect(after.isManual).toBe(false);
    });

    it("leaves every extracted column null for a line the reviewer added by hand", async () => {
      prisma.seedReceipt();
      await service.update(
        1,
        {
          items: [
            {
              lineNumber: 2,
              medicineId: 100,
              productName: "Added by hand",
              quantity: 5,
              batchNumber: "BATCH-C",
              expiryDate: FAR_FUTURE.toISOString(),
              mrp: 18,
              purchaseRate: 13,
              sellingPrice: 17,
            },
          ],
        },
        STAFF,
      );

      expect(prisma.items[0].extractedProductName).toBeNull();
      expect(prisma.items[0].extractedQuantity).toBeNull();
      expect(prisma.items[0].extractedRawLine).toBeNull();
      expect(prisma.items[0].isManual).toBe(true);
    });

    it("refuses to edit a receipt that is with the owner", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL }));
      await expect(service.update(1, { invoiceNumber: "INV-2" }, STAFF)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.receipts[0].invoiceNumber).toBe("INV-1");
    });

    it("refuses to edit an approved receipt", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.APPROVED }));
      await expect(service.update(1, { invoiceNumber: "INV-2" }, STAFF)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("rejects a medicine id that does not exist, before writing anything", async () => {
      prisma.seedReceipt();
      await expect(
        service.update(1, { items: [{ lineNumber: 1, medicineId: 999_999 }] }, STAFF),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.items).toHaveLength(1);
    });

    it("rejects a supplier id that does not exist", async () => {
      prisma.seedReceipt();
      await expect(service.update(1, { supplierId: 4_242 }, STAFF)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it("recomputes the duplicate key when the invoice number changes", async () => {
      prisma.seedReceipt();
      await service.update(1, { invoiceNumber: "inv/2026/9999" }, STAFF);
      // Same supplier, cosmetic reformatting of the number, so the key is stable.
      expect(prisma.receipts[0].duplicateKey).toBe("5:INV20269999");
    });

    it("records the fields that actually changed", async () => {
      prisma.seedReceipt();
      await service.update(1, { invoiceNumber: "INV-77" }, STAFF);
      const audit = prisma.audits.find((a) => a.action === ReceiptAuditAction.ITEM_CORRECTED);
      const payload = audit?.payload as { headerChanged: Record<string, unknown> };
      expect(Object.keys(payload.headerChanged)).toEqual(["invoiceNumber"]);
    });
  });

  describe("createManual", () => {
    const dto = {
      supplierId: 5,
      invoiceNumber: "MAN-1",
      invoiceDate: "2026-09-01",
      items: [
        {
          lineNumber: 1,
          medicineId: 100,
          productName: "Dolo 650",
          quantity: 10,
          batchNumber: "B1",
          expiryDate: FAR_FUTURE.toISOString(),
          mrp: 18,
          purchaseRate: 13.5,
          sellingPrice: 17,
        },
      ],
    };

    it("creates a receipt in REVIEW_REQUIRED and allocates a number", async () => {
      prisma.suppliers = [{ id: 5, name: "Sunrise Pharma", gstin: null }];
      const created = await service.createManual(dto, STAFF);

      expect(created.status).toBe(ReceiptStatus.REVIEW_REQUIRED);
      expect(created.receiptNumber).toBe("SR/2026-27/000001");
      expect(created.extractionProvider).toBe("MANUAL");
      expect(created.items).toHaveLength(1);
    });

    it("numbers receipts from an atomic counter, never a timestamp", async () => {
      prisma.suppliers = [{ id: 5, name: "Sunrise Pharma", gstin: null }];
      await service.createManual(dto, STAFF);
      await service.createManual({ ...dto, invoiceNumber: "MAN-2" }, STAFF);
      const numbers = prisma.receipts.map((r) => r.receiptNumber).sort();
      expect(numbers).toEqual(["SR/2026-27/000001", "SR/2026-27/000002"]);
    });

    it("refuses an unknown supplier", async () => {
      prisma.suppliers = [];
      await expect(service.createManual(dto, STAFF)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.receipts).toHaveLength(0);
    });

    it("refuses a second bill with the same supplier and invoice number", async () => {
      // The UNIQUE duplicateKey turns this into a hard failure rather than a
      // racy application-level pre-check.
      prisma.suppliers = [{ id: 5, name: "Sunrise Pharma", gstin: null }];
      await service.createManual(dto, STAFF);
      await expect(service.createManual(dto, STAFF)).rejects.toThrow(/Unique constraint/);
      expect(prisma.receipts).toHaveLength(1);
    });
  });

  describe("runExtraction", () => {
    it("refuses to re-extract a submitted receipt, whose lines are frozen", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.PENDING_APPROVAL, documentId: 7 }));
      prisma.documents = [{ id: 7, storageKey: "2026/x.bin", checksumSha256: "abc" }];

      await expect(service.runExtraction(1, STAFF)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.items).toHaveLength(1); // nothing was replaced
    });

    it("refuses to re-extract an approved receipt", async () => {
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.APPROVED, documentId: 7 }));
      prisma.documents = [{ id: 7, storageKey: "2026/x.bin", checksumSha256: "abc" }];
      await expect(service.runExtraction(1, STAFF)).rejects.toBeInstanceOf(ConflictException);
    });

    it("refuses when there is no document to read", async () => {
      prisma.seedReceipt();
      await expect(service.runExtraction(1, STAFF)).rejects.toBeInstanceOf(BadRequestException);
    });

    it("records FAILED with the reason instead of throwing", async () => {
      // An unreachable OCR gateway must not be a 500 and a lost upload; it is a
      // FAILED receipt that staff can retry.
      prisma.seedReceipt(goodReceipt({ status: ReceiptStatus.FAILED, documentId: 7 }));
      prisma.documents = [{ id: 7, storageKey: "2026/x.bin", checksumSha256: "abc" }];
      service = makeService(prisma, {
        extract: jest.fn(async () => {
          throw new Error("gateway timeout");
        }),
      });

      await service.runExtraction(1, STAFF);

      expect(prisma.receipts[0].status).toBe(ReceiptStatus.FAILED);
      expect(String(prisma.receipts[0].extractionError)).toContain("gateway timeout");
      expect(prisma.items).toHaveLength(1); // no half-populated line set
    });
  });

  describe("getDocument", () => {
    it("refuses a CUSTOMER", async () => {
      // A bill reveals what the business pays its suppliers. The controller's
      // role guard is the outer wall; this is the inner one.
      prisma.seedReceipt(goodReceipt({ documentId: 7 }));
      prisma.documents = [{ id: 7, storageKey: "2026/x.bin", checksumSha256: "abc" }];
      await expect(service.getDocument(1, CUSTOMER)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("404s a receipt that has no document", async () => {
      prisma.seedReceipt();
      await expect(service.getDocument(1, STAFF)).rejects.toThrow(/no uploaded document/i);
    });

    it("returns the bytes for staff", async () => {
      prisma.seedReceipt(goodReceipt({ documentId: 7 }));
      prisma.documents = [
        { id: 7, storageKey: "2026/x.bin", checksumSha256: "abc", originalName: "b.txt", mimeType: "text/plain" },
      ];
      const result = await service.getDocument(1, STAFF);
      expect(result.originalName).toBe("b.txt");
      expect(result.mimeType).toBe("text/plain");
    });
  });

  describe("findOne", () => {
    it("surfaces the live validation verdict and document integrity", async () => {
      prisma.seedReceipt(goodReceipt({ documentId: 7 }));
      prisma.documents = [{ id: 7, storageKey: "2026/x.bin", checksumSha256: "abc" }];
      const found = await service.findOne(1, STAFF);
      expect(found.validation.canSubmit).toBe(true);
      expect(found.documentIntegrity).toBe(true);
    });

    it("404s an unknown receipt", async () => {
      await expect(service.findOne(999, STAFF)).rejects.toThrow(/not found/);
    });
  });
});
