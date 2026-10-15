import { Prisma } from "@prisma/client";
import { UnifiedInvoiceRegisterService } from "./unified-invoice-register.service";
import type { PrismaService } from "../prisma/prisma.service";
import type { QueryUnifiedInvoicesDto } from "./dto/query-unified-invoices.dto";

/**
 * UnifiedInvoiceRegisterService — GET /api/invoices/unified (Phase 1.2).
 *
 * In-memory unit tests with a recording Prisma mock. They pin:
 *   - the merged date-desc timeline with correct source/direction/role,
 *   - cross-ledger pagination driven by summed counts,
 *   - the source filter touching only the selected ledger,
 *   - search/date filters built as parameterized stored-column `where`s,
 *   - honesty: a null purchase amount stays null, and a purchase's document
 *     date prefers the supplier invoice date over the recorded time.
 */

function decimal(value: string): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

function buildEnv() {
  const invoice = { count: jest.fn(), findMany: jest.fn() };
  const offlineSale = { count: jest.fn(), findMany: jest.fn() };
  const stockReceipt = { count: jest.fn(), findMany: jest.fn() };

  invoice.count.mockResolvedValue(0);
  invoice.findMany.mockResolvedValue([]);
  offlineSale.count.mockResolvedValue(0);
  offlineSale.findMany.mockResolvedValue([]);
  stockReceipt.count.mockResolvedValue(0);
  stockReceipt.findMany.mockResolvedValue([]);

  const prisma = { invoice, offlineSale, stockReceipt };
  const service = new UnifiedInvoiceRegisterService(prisma as unknown as PrismaService);
  return { service, invoice, offlineSale, stockReceipt };
}

const onlineRow = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  invoiceNumber: "INV/2026-27/000001",
  invoiceDate: new Date("2026-09-20T00:00:00.000Z"),
  currency: "INR",
  buyerFullName: "Rahul Sharma",
  buyerBusinessName: null,
  buyerEmail: "rahul@example.com",
  buyerPhone: null,
  buyerGstin: null,
  totalAmount: decimal("118.00"),
  ...overrides,
});

const offlineRow = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  referenceNumber: "OS/2026-27/000001",
  status: "RECORDED",
  customerName: "Walk-in",
  customerPhone: "9876543210",
  customerEmail: null,
  grandTotal: decimal("500.00"),
  createdAt: new Date("2026-09-25T10:00:00.000Z"),
  ...overrides,
});

const purchaseRow = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  receiptNumber: "SR/2026-27/000001",
  status: "APPROVED",
  supplierName: "Acme Distributors",
  supplierGstin: "27SUPP1234F1Z5",
  invoiceNumber: "BILL-77",
  invoiceDate: new Date("2026-09-22T00:00:00.000Z"),
  grandTotal: decimal("1000.00"),
  createdAt: new Date("2026-09-30T12:00:00.000Z"),
  ...overrides,
});

describe("UnifiedInvoiceRegisterService.findAll — merged timeline", () => {
  it("merges the three ledgers date-desc with explicit source, direction and counterparty role", async () => {
    const env = buildEnv();
    env.invoice.count.mockResolvedValue(1);
    env.invoice.findMany.mockResolvedValue([onlineRow()]);
    env.offlineSale.count.mockResolvedValue(1);
    env.offlineSale.findMany.mockResolvedValue([offlineRow()]);
    env.stockReceipt.count.mockResolvedValue(1);
    env.stockReceipt.findMany.mockResolvedValue([purchaseRow()]);

    const result = await env.service.findAll({} as QueryUnifiedInvoicesDto);

    expect(result.data.map((row) => row.documentNumber)).toEqual([
      "OS/2026-27/000001", // 25th
      "SR/2026-27/000001", // 22nd (supplier invoice date beats recorded 30th)
      "INV/2026-27/000001", // 20th
    ]);
    expect(result.data[0]).toMatchObject({ source: "OFFLINE", direction: "SALE", counterpartyRole: "BUYER", currency: "INR" });
    expect(result.data[1]).toMatchObject({ source: "PURCHASE", direction: "PURCHASE", counterpartyRole: "SUPPLIER" });
    expect(result.data[2]).toMatchObject({ source: "ONLINE", direction: "SALE", counterpartyRole: "BUYER" });
    expect(result.meta).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });
  });

  it("exposes the counterparty correctly per source (buyer email for sales, supplier GSTIN for purchases)", async () => {
    const env = buildEnv();
    env.invoice.count.mockResolvedValue(1);
    env.invoice.findMany.mockResolvedValue([onlineRow()]);
    env.stockReceipt.count.mockResolvedValue(1);
    env.stockReceipt.findMany.mockResolvedValue([purchaseRow()]);

    const result = await env.service.findAll({} as QueryUnifiedInvoicesDto);

    const online = result.data.find((row) => row.source === "ONLINE")!;
    expect(online.counterparty).toEqual({ name: "Rahul Sharma", email: "rahul@example.com", phone: null, gstin: null });
    const purchase = result.data.find((row) => row.source === "PURCHASE")!;
    expect(purchase.counterparty).toMatchObject({ name: "Acme Distributors", gstin: "27SUPP1234F1Z5" });
  });

  it("paginates the merged timeline using summed counts, and bounds each ledger fetch to page*pageSize", async () => {
    const env = buildEnv();
    env.invoice.count.mockResolvedValue(2);
    env.invoice.findMany.mockResolvedValue([
      onlineRow({ id: 1, invoiceDate: new Date("2026-09-20T00:00:00.000Z"), invoiceNumber: "INV/2026-27/000001" }),
      onlineRow({ id: 2, invoiceDate: new Date("2026-09-10T00:00:00.000Z"), invoiceNumber: "INV/2026-27/000002" }),
    ]);
    env.offlineSale.count.mockResolvedValue(1);
    env.offlineSale.findMany.mockResolvedValue([offlineRow()]);
    env.stockReceipt.count.mockResolvedValue(1);
    env.stockReceipt.findMany.mockResolvedValue([purchaseRow()]);

    const result = await env.service.findAll({ page: 2, pageSize: 1 } as QueryUnifiedInvoicesDto);

    // merged: offline25, purchase22, online20, online10 → page 2 (size 1) = purchase
    expect(result.data).toHaveLength(1);
    expect(result.data[0].documentNumber).toBe("SR/2026-27/000001");
    expect(result.meta).toEqual({ page: 2, pageSize: 1, total: 4, totalPages: 4 });
    for (const target of [env.invoice, env.offlineSale, env.stockReceipt]) {
      expect(target.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 2 }));
    }
  });

  it("empty result → totalPages 0 (not NaN) and an empty page", async () => {
    const env = buildEnv();
    const result = await env.service.findAll({} as QueryUnifiedInvoicesDto);
    expect(result.data).toEqual([]);
    expect(result.meta).toEqual({ page: 1, pageSize: 20, total: 0, totalPages: 0 });
  });
});

describe("UnifiedInvoiceRegisterService.findAll — filters", () => {
  it("source filter reads ONLY the selected ledger", async () => {
    const env = buildEnv();
    env.stockReceipt.count.mockResolvedValue(1);
    env.stockReceipt.findMany.mockResolvedValue([purchaseRow()]);

    const result = await env.service.findAll({ source: "PURCHASE" } as QueryUnifiedInvoicesDto);

    expect(result.data).toHaveLength(1);
    expect(env.invoice.findMany).not.toHaveBeenCalled();
    expect(env.offlineSale.findMany).not.toHaveBeenCalled();
    expect(env.stockReceipt.findMany).toHaveBeenCalledTimes(1);
  });

  it("search builds a parameterized OR over stored document/counterparty columns", async () => {
    const env = buildEnv();
    await env.service.findAll({ search: "acme" } as QueryUnifiedInvoicesDto);

    expect(env.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([{ invoiceNumber: { contains: "acme", mode: "insensitive" } }]),
        }),
      }),
    );
    expect(env.offlineSale.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([{ referenceNumber: { contains: "acme", mode: "insensitive" } }]),
        }),
      }),
    );
    const purchaseArgs = env.stockReceipt.findMany.mock.calls[0][0] as {
      where: { AND: Array<{ OR: unknown[] }> };
    };
    const purchaseOr = purchaseArgs.where.AND[0].OR;
    expect(purchaseOr).toEqual(
      expect.arrayContaining([{ supplierName: { contains: "acme", mode: "insensitive" } }]),
    );
  });

  it("online search covers the advertised phone and GSTIN counterparty fields", async () => {
    const env = buildEnv();
    await env.service.findAll({ source: "ONLINE", search: "+91" } as QueryUnifiedInvoicesDto);

    const onlineOr = (env.invoice.findMany.mock.calls[0][0] as {
      where: { OR: unknown[] };
    }).where.OR;
    expect(onlineOr).toEqual(
      expect.arrayContaining([
        { buyerPhone: { contains: "+91", mode: "insensitive" } },
        { buyerGstin: { contains: "+91", mode: "insensitive" } },
      ]),
    );
    expect(env.offlineSale.findMany).not.toHaveBeenCalled();
  });

  it("date range filters online by invoiceDate and offline by createdAt (inclusive IST business-day bounds)", async () => {
    const env = buildEnv();
    await env.service.findAll({ fromDate: "2026-09-01", toDate: "2026-09-30" } as QueryUnifiedInvoicesDto);

    const range = { gte: new Date("2026-08-31T18:30:00.000Z"), lte: new Date("2026-09-30T18:29:59.999Z") };
    expect(env.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ invoiceDate: range }) }),
    );
    expect(env.offlineSale.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ createdAt: range }) }),
    );
  });

  it("date range includes records sold in the early IST morning that UTC midnight would drop", async () => {
    const env = buildEnv();
    await env.service.findAll({ fromDate: "2026-09-05", toDate: "2026-09-05" } as QueryUnifiedInvoicesDto);

    // 03:00 IST on the 5th is stored as 21:30 UTC on the 4th.
    const range = { gte: new Date("2026-09-04T18:30:00.000Z"), lte: new Date("2026-09-05T18:29:59.999Z") };
    expect(env.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ invoiceDate: range }) }),
    );
    expect(range.gte.getTime()).toBeLessThan(new Date("2026-09-05T00:00:00.000Z").getTime());
  });

  it("purchase date range matches the supplier invoice date when known, else the recorded time", async () => {
    const env = buildEnv();
    await env.service.findAll({ fromDate: "2026-09-01", toDate: "2026-09-30" } as QueryUnifiedInvoicesDto);

    const args = env.stockReceipt.findMany.mock.calls[0][0] as { where: { AND: Array<{ OR: unknown[] }> } };
    const range = { gte: new Date("2026-08-31T18:30:00.000Z"), lte: new Date("2026-09-30T18:29:59.999Z") };
    expect(args.where.AND).toEqual(
      expect.arrayContaining([
        { OR: [{ invoiceDate: range }, { invoiceDate: null, createdAt: range }] },
      ]),
    );
  });

  it("no filters → no where clauses at all (never an empty OR)", async () => {
    const env = buildEnv();
    await env.service.findAll({} as QueryUnifiedInvoicesDto);

    expect(env.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    expect(env.offlineSale.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    expect(env.stockReceipt.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
  });
});

describe("UnifiedInvoiceRegisterService.findAll — honesty", () => {
  it("a purchase whose total was never read keeps a NULL amount (never ₹0.00)", async () => {
    const env = buildEnv();
    env.stockReceipt.count.mockResolvedValue(1);
    env.stockReceipt.findMany.mockResolvedValue([purchaseRow({ grandTotal: null })]);

    const result = await env.service.findAll({ source: "PURCHASE" } as QueryUnifiedInvoicesDto);

    expect(result.data[0].amount).toBeNull();
  });

  it("formats sale amounts as fixed-2 strings", async () => {
    const env = buildEnv();
    env.invoice.count.mockResolvedValue(1);
    env.invoice.findMany.mockResolvedValue([onlineRow({ totalAmount: decimal("118.5") })]);
    env.offlineSale.count.mockResolvedValue(1);
    env.offlineSale.findMany.mockResolvedValue([offlineRow({ grandTotal: decimal("500") })]);

    const result = await env.service.findAll({} as QueryUnifiedInvoicesDto);

    expect(result.data.find((r) => r.source === "ONLINE")!.amount).toBe("118.50");
    expect(result.data.find((r) => r.source === "OFFLINE")!.amount).toBe("500.00");
  });
});
