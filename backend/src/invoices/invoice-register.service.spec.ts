import { Prisma } from "@prisma/client";
import { InvoiceService } from "./invoice.service";
import { QueryInvoicesDto } from "./dto/query-invoices.dto";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * InvoiceService.findAllRegister (Phase 5.11) — server-side paginated, safe
 * read of the FROZEN stored invoices.
 *
 * The stub reproduces the Prisma semantics the service actually relies on
 * (contains/insensitive for text, exact id, DateTime bounds for date filters,
 * invoiceDate desc / id desc ordering, skip/take pagination) so the tests
 * exercise real filtering + pagination behavior without a database.
 */

function decimal(value: string): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

function invoiceRow(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    invoiceNumber: `INV/2026-27/${String(id).padStart(6, "0")}`,
    financialYear: "2026-27",
    invoiceDate: new Date("2026-09-01T00:00:00Z"),
    taxMode: "INCLUSIVE",
    currency: "INR",
    orderId: 100 + id,
    paymentId: 500 + id,
    sellerLegalName: "Acme Chemists Pvt Ltd",
    sellerGstin: "27SEL1234F1Z5",
    buyerFullName: "Alice Buyer",
    buyerEmail: "alice@example.com",
    taxableAmount: decimal("100.00"),
    totalTax: decimal("18.00"),
    totalAmount: decimal("118.00"),
    createdAt: new Date("2026-09-02T00:00:00Z"),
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
  const calls: { where: unknown[]; findMany: unknown[] } = { where: [], findMany: [] };

  const prisma = {
    invoice: {
      count: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(where, r)).length),
      findMany: jest.fn(async ({ where, skip, take }: { where: Record<string, unknown>; skip: number; take: number }) => {
        calls.findMany.push({ where, skip, take });
        const filtered = rows
          .filter((r) => matches(where, r))
          .sort((a, b) => {
            const byDate = (b.invoiceDate as Date).getTime() - (a.invoiceDate as Date).getTime();
            return byDate !== 0 ? byDate : (b.id as number) - (a.id as number);
          });
        return filtered.slice(skip, skip + take);
      }),
    },
  } as unknown as PrismaService;

  const service = new InvoiceService(prisma);
  return { service, prisma: prisma as unknown as { invoice: { count: jest.Mock; findMany: jest.Mock } }, calls };
}

const ROWS = [
  invoiceRow(3, { invoiceDate: new Date("2026-09-20T00:00:00Z"), buyerEmail: "zoe@example.com" }),
  invoiceRow(2, { invoiceNumber: "INV/2026-27/000042", invoiceDate: new Date("2026-09-10T00:00:00Z"), buyerEmail: "alice@example.com" }),
  invoiceRow(1, { invoiceDate: new Date("2026-09-01T00:00:00Z"), buyerEmail: "bob@example.com" }),
];

describe("InvoiceService.findAllRegister — pagination", () => {
  it("returns the project envelope { data, meta: { page, pageSize, total, totalPages } }", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    expect(result.data).toHaveLength(3);
    expect(result.meta).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });
  });

  it("orders by invoiceDate desc then id desc (newest first)", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    expect(result.data.map((r) => r.id)).toEqual([3, 2, 1]);
  });

  it("honors server-side skip/take — never loads the whole table into memory", async () => {
    const { service, prisma } = buildEnv(ROWS);
    await service.findAllRegister({ page: 2, pageSize: 1 });
    expect(prisma.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 1, take: 1 }),
    );
  });

  it("computes totalPages per pageSize with 0 for an empty set", async () => {
    const { service } = buildEnv([]);
    const result = await service.findAllRegister({ page: 1, pageSize: 20 });
    expect(result.meta.total).toBe(0);
    expect(result.meta.totalPages).toBe(0);
    expect(result.data).toEqual([]);
  });
});

describe("InvoiceService.findAllRegister — filters", () => {
  it("filters invoice numbers case-insensitively (contains)", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({ invoiceNumber: "inv/2026-27/00004" });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].invoiceNumber).toBe("INV/2026-27/000042");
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

  it("filters by date range using inclusive IST business-day boundaries", async () => {
    const { service, prisma } = buildEnv(ROWS);
    const result = await service.findAllRegister({ fromDate: "2026-09-05", toDate: "2026-09-15" });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe(2);

    const where = prisma.invoice.findMany.mock.calls.at(-1)![0].where.invoiceDate;
    expect(where.gte).toEqual(new Date("2026-09-04T18:30:00.000Z"));
    expect(where.lte).toEqual(new Date("2026-09-15T18:29:59.999Z"));
  });

  it("count uses the exact same where as findMany (server-side totals respect filters)", async () => {
    const { service, prisma } = buildEnv(ROWS);
    await service.findAllRegister({ customerEmail: "example.com" });
    const countWhere = prisma.invoice.count.mock.calls.at(-1)![0].where;
    const manyWhere = prisma.invoice.findMany.mock.calls.at(-1)![0].where;
    expect(countWhere).toEqual(manyWhere);
  });
});

describe("InvoiceService.findAllRegister — safe surface", () => {
  it("returns amounts as fixed-2 strings, never raw Decimals", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    for (const row of result.data) {
      expect(row.taxableAmount).toBe("100.00");
      expect(row.totalTax).toBe("18.00");
      expect(row.totalAmount).toBe("118.00");
      expect(typeof row.taxableAmount).toBe("string");
    }
  });

  it("returns ONLY the documented safe register fields (no line items, no secrets, no recon objects)", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    const row = result.data[0] as unknown as Record<string, unknown>;
    const keys = Object.keys(row).sort();
    expect(keys).toEqual([
      "createdAt",
      "currency",
      "financialYear",
      "id",
      "invoiceDate",
      "invoiceNumber",
      "orderId",
      "paymentId",
      "buyerEmail",
      "buyerFullName",
      "sellerGstin",
      "sellerLegalName",
      "taxMode",
      "taxableAmount",
      "totalAmount",
      "totalTax",
    ].sort());

    expect(row.items).toBeUndefined();
    expect(JSON.stringify(row)).not.toMatch(/signature|secret|token|credential|key/i);
  });
});