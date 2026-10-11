import { Prisma } from "@prisma/client";
import { CreditNotesService } from "./credit-notes.service";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * CreditNotesService.findAllRegister (Phase 5.11) — server-side paginated,
 * safe read of the FROZEN stored credit notes.
 *
 * The stub reproduces the Prisma semantics the service relies on so the tests
 * exercise real filtering + pagination + frozen-total behavior without a
 * database. Nothing is recomputed from live profiles or tax data here.
 */

function decimal(value: string): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

function creditNoteRow(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    creditNoteNumber: `CN/2026-27/${String(id).padStart(6, "0")}`,
    financialYear: "2026-27",
    issuedAt: new Date("2026-09-15T00:00:00Z"),
    taxMode: "INCLUSIVE",
    currency: "INR",
    reason: "Full refund of order",
    orderId: 100 + id,
    paymentId: 500 + id,
    invoiceId: 200 + id,
    originalInvoiceNumber: `INV/2026-27/${String(100 + id).padStart(6, "0")}`,
    originalInvoiceDate: new Date("2026-09-01T00:00:00Z"),
    sellerLegalName: "Acme Chemists Pvt Ltd",
    sellerGstin: "27SEL1234F1Z5",
    buyerFullName: "Alice Buyer",
    buyerEmail: "alice@example.com",
    taxableAmount: decimal("100.00"),
    totalTax: decimal("18.00"),
    totalAmount: decimal("118.00"),
    createdAt: new Date("2026-09-16T00:00:00Z"),
    ...overrides,
  };
}

/** Simulates the Prisma where operators used by findAllRegister. */
function matches(where: Record<string, unknown>, row: Record<string, unknown>): boolean {
  for (const [key, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    if (typeof cond !== "object" || cond === null || Array.isArray(cond)) {
      if (row[key] !== cond) return false;
      continue;
    }
    const c = cond as Record<string, unknown>;
    if (typeof c.contains === "string") {
      const mode = c.mode === "insensitive";
      const needle = mode ? c.contains.toLowerCase() : c.contains;
      const hay = String(row[key]);
      if (mode ? !hay.toLowerCase().includes(needle) : !hay.includes(needle)) return false;
      continue;
    }
    if (c.gte || c.lte) {
      const value = row[key] as Date | undefined;
      if (!value) return false;
      if (c.gte instanceof Date && value < c.gte) return false;
      if (c.lte instanceof Date && value > c.lte) return false;
      continue;
    }
    if (row[key] !== cond) return false;
  }
  return true;
}

function buildEnv(rows: Record<string, unknown>[]) {
  const prisma = {
    creditNote: {
      count: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(where, r)).length),
      findMany: jest.fn(async ({ where, skip, take }: { where: Record<string, unknown>; skip: number; take: number }) => {
        const filtered = rows
          .filter((r) => matches(where, r))
          .sort((a, b) => {
            const byDate = (b.issuedAt as Date).getTime() - (a.issuedAt as Date).getTime();
            return byDate !== 0 ? byDate : (b.id as number) - (a.id as number);
          });
        return filtered.slice(skip, skip + take);
      }),
    },
  } as unknown as PrismaService;

  const service = new CreditNotesService(prisma);
  return { service, prisma: prisma as unknown as { creditNote: { count: jest.Mock; findMany: jest.Mock } } };
}

const ROWS = [
  creditNoteRow(3, { issuedAt: new Date("2026-09-20T00:00:00Z"), buyerEmail: "zoe@example.com" }),
  creditNoteRow(2, { creditNoteNumber: "CN/2026-27/000077", issuedAt: new Date("2026-09-10T00:00:00Z"), buyerEmail: "alice@example.com" }),
  creditNoteRow(1, { issuedAt: new Date("2026-09-05T00:00:00Z"), buyerEmail: "bob@example.com" }),
];

describe("CreditNotesService.findAllRegister — pagination", () => {
  it("returns the project envelope { data, meta: { page, pageSize, total, totalPages } }", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    expect(result.data).toHaveLength(3);
    expect(result.meta).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });
  });

  it("orders by issuedAt desc then id desc (newest first)", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    expect(result.data.map((r) => r.id)).toEqual([3, 2, 1]);
  });

  it("honors server-side skip/take — never loads the whole table into memory", async () => {
    const { service, prisma } = buildEnv(ROWS);
    await service.findAllRegister({ page: 2, pageSize: 1 });
    expect(prisma.creditNote.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 1, take: 1 }));
  });

  it("computes totalPages with 0 for an empty set", async () => {
    const { service } = buildEnv([]);
    const result = await service.findAllRegister({ page: 1, pageSize: 20 });
    expect(result.meta.total).toBe(0);
    expect(result.meta.totalPages).toBe(0);
  });
});

describe("CreditNotesService.findAllRegister — filters (frozen stored columns)", () => {
  it("filters credit-note numbers case-insensitively (contains)", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({ creditNoteNumber: "cn/2026-27/00007" });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].creditNoteNumber).toBe("CN/2026-27/000077");
  });

  it("filters by original invoice number case-insensitively", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({ invoiceNumber: "inv/2026" });
    expect(result.data).toHaveLength(3);
    const narrowed = await service.findAllRegister({ invoiceNumber: "INV/2026-27/000103" });
    expect(narrowed.data).toHaveLength(1);
    expect(narrowed.data[0].id).toBe(3);
  });

  it("filters by exact order id", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({ orderId: 101 });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe(1);
  });

  it("filters by frozen buyer email case-insensitively", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({ customerEmail: "ALICE@example.com" });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].buyerEmail).toBe("alice@example.com");
  });

  it("filters by issue-date range with inclusive IST business-day boundaries", async () => {
    const { service, prisma } = buildEnv(ROWS);
    const result = await service.findAllRegister({ fromDate: "2026-09-08", toDate: "2026-09-12" });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe(2);

    const where = prisma.creditNote.findMany.mock.calls.at(-1)![0].where.issuedAt;
    expect(where.gte).toEqual(new Date("2026-09-07T18:30:00.000Z"));
    expect(where.lte).toEqual(new Date("2026-09-12T18:29:59.999Z"));
  });

  it("count respects the same where as findMany", async () => {
    const { service, prisma } = buildEnv(ROWS);
    await service.findAllRegister({ orderId: 102 });
    expect(prisma.creditNote.count.mock.calls.at(-1)![0].where).toEqual(prisma.creditNote.findMany.mock.calls.at(-1)![0].where);
  });
});

describe("CreditNotesService.findAllRegister — safe surface", () => {
  it("returns the FROZEN stored totals as fixed-2 strings — never recomputed", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    for (const row of result.data) {
      expect(row.taxableAmount).toBe("100.00");
      expect(row.totalTax).toBe("18.00");
      expect(row.totalAmount).toBe("118.00");
      expect(typeof row.taxableAmount).toBe("string");
    }
  });

  it("exposes ONLY the documented safe fields (no items, no secrets)", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    const row = result.data[0] as unknown as Record<string, unknown>;
    expect(Object.keys(row).sort()).toEqual([
      "id",
      "creditNoteNumber",
      "financialYear",
      "issuedAt",
      "taxMode",
      "currency",
      "reason",
      "orderId",
      "paymentId",
      "invoiceId",
      "originalInvoiceNumber",
      "originalInvoiceDate",
      "sellerLegalName",
      "sellerGstin",
      "buyerFullName",
      "buyerEmail",
      "taxableAmount",
      "totalTax",
      "totalAmount",
      "createdAt",
    ].sort());

    expect(row.items).toBeUndefined();
    expect(JSON.stringify(row)).not.toMatch(/signature|secret|token|credential|key/i);
  });
});