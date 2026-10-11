import { PaymentProvider, PaymentStatus, Prisma } from "@prisma/client";
import { PaymentsService } from "./payments.service";
import type { PrismaService } from "../prisma/prisma.service";
import { RazorpayGateway } from "./razorpay/razorpay.gateway";
import { ConfigService } from "@nestjs/config";

/**
 * PaymentsService.findAllRegister (Phase 5.11) — server-side paginated,
 * safe read of stored payments incl. Phase 5.8 refund-reconciliation metadata.
 *
 * The stub reproduces the Prisma semantics the service relies on so the tests
 * exercise real filtering + pagination + the safe `formatPayment` shape
 * without a database. Critically: rows are the CUSTOMER-safe formatPayment
 * shape and NEVER carry checkout info (key id / Razorpay order id / amount
 * intent) because the register is not a checkout driver.
 */

function decimal(value: string): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

function paymentRow(id: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    orderId: 100 + id,
    amount: decimal("118.00"),
    currency: "INR",
    status: PaymentStatus.SUCCEEDED,
    provider: PaymentProvider.RAZORPAY,
    providerPaymentId: `pay_${id}ABC`,
    providerOrderId: `order_${id}XYZ`,
    providerRefundId: null,
    refundedAt: null,
    refundAmount: null,
    refundCurrency: null,
    createdAt: new Date("2026-09-10T00:00:00Z"),
    updatedAt: new Date("2026-09-11T00:00:00Z"),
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
    payment: {
      count: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(where, r)).length),
      findMany: jest.fn(async ({ where, skip, take }: { where: Record<string, unknown>; skip: number; take: number }) => {
        const filtered = rows
          .filter((r) => matches(where, r))
          .sort((a, b) => {
            const byDate = (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime();
            return byDate !== 0 ? byDate : (b.id as number) - (a.id as number);
          });
        return filtered.slice(skip, skip + take);
      }),
    },
  } as unknown as PrismaService;

  const config = { get: jest.fn(() => "") } as unknown as ConfigService;
  const gateway = {} as unknown as RazorpayGateway;
  const service = new PaymentsService(prisma, config, gateway);
  return { service, prisma: prisma as unknown as { payment: { count: jest.Mock; findMany: jest.Mock } } };
}

const ROWS = [
  paymentRow(3, { createdAt: new Date("2026-09-20T00:00:00Z"), status: PaymentStatus.REFUNDED, amount: decimal("45.00"), providerRefundId: "rfnd_3ZZZ", refundedAt: new Date("2026-09-21T00:00:00Z"), refundAmount: decimal("45.00"), refundCurrency: "INR" }),
  paymentRow(2, { createdAt: new Date("2026-09-10T00:00:00Z"), status: PaymentStatus.FAILED, provider: PaymentProvider.MANUAL, amount: decimal("60.00") }),
  paymentRow(1, { createdAt: new Date("2026-09-01T00:00:00Z"), status: PaymentStatus.PENDING, amount: decimal("12.00") }),
];

describe("PaymentsService.findAllRegister — pagination", () => {
  it("returns the project envelope { data, meta: { page, pageSize, total, totalPages } }", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    expect(result.data).toHaveLength(3);
    expect(result.meta).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });
  });

  it("orders by createdAt desc (newest payment first)", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    expect(result.data.map((r) => r.paymentId)).toEqual([3, 2, 1]);
  });

  it("honors server-side skip/take — never loads the whole table into memory", async () => {
    const { service, prisma } = buildEnv(ROWS);
    await service.findAllRegister({ page: 2, pageSize: 1 });
    expect(prisma.payment.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 1, take: 1 }));
  });

  it("computes totalPages with 0 for an empty set", async () => {
    const { service } = buildEnv([]);
    const result = await service.findAllRegister({ page: 1, pageSize: 20 });
    expect(result.meta.total).toBe(0);
    expect(result.meta.totalPages).toBe(0);
  });
});

describe("PaymentsService.findAllRegister — filters", () => {
  it("filters by exact status", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({ status: PaymentStatus.REFUNDED });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].status).toBe(PaymentStatus.REFUNDED);
  });

  it("filters by exact provider", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({ provider: PaymentProvider.MANUAL });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].provider).toBe(PaymentProvider.MANUAL);
  });

  it("filters by exact order id and exact payment id", async () => {
    const { service } = buildEnv(ROWS);
    const byOrder = await service.findAllRegister({ orderId: 102 });
    expect(byOrder.data).toHaveLength(1);
    expect(byOrder.data[0].paymentId).toBe(2);

    const byId = await service.findAllRegister({ paymentId: 3 });
    expect(byId.data).toHaveLength(1);
    expect(byId.data[0].paymentId).toBe(3);
  });

  it("filters by creation-date range with inclusive IST business-day boundaries", async () => {
    const { service, prisma } = buildEnv(ROWS);
    const result = await service.findAllRegister({ fromDate: "2026-09-05", toDate: "2026-09-15" });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].paymentId).toBe(2);

    const where = prisma.payment.findMany.mock.calls.at(-1)![0].where.createdAt;
    expect(where.gte).toEqual(new Date("2026-09-04T18:30:00.000Z"));
    expect(where.lte).toEqual(new Date("2026-09-15T18:29:59.999Z"));
  });

  it("count respects the same where as findMany", async () => {
    const { service, prisma } = buildEnv(ROWS);
    await service.findAllRegister({ status: PaymentStatus.SUCCEEDED });
    expect(prisma.payment.count.mock.calls.at(-1)![0].where).toEqual(prisma.payment.findMany.mock.calls.at(-1)![0].where);
  });
});

describe("PaymentsService.findAllRegister — safe reconciliation shape", () => {
  it("exposes the refund reconciliation metadata when present", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({ status: PaymentStatus.REFUNDED });
    const row = result.data[0];
    expect(row.providerRefundId).toBe("rfnd_3ZZZ");
    expect(row.refundedAt).toEqual(new Date("2026-09-21T00:00:00Z"));
    expect(row.refundAmount).toBe("45.00");
    expect(row.refundCurrency).toBe("INR");
  });

  it("returns NULL refund reconciliation fields for non-refunded payments", async () => {
    const { service } = buildEnv(ROWS);
    const row = (await service.findAllRegister({ paymentId: 1 })).data[0];
    expect(row.providerRefundId).toBeNull();
    expect(row.refundedAt).toBeNull();
    expect(row.refundAmount).toBeNull();
    expect(row.refundCurrency).toBeNull();
  });

  it("amounts are fixed-2 strings, never raw Decimals", async () => {
    const { service } = buildEnv(ROWS);
    const result = await service.findAllRegister({});
    for (const row of result.data) {
      expect(typeof row.amount).toBe("string");
      expect(row.amount).toMatch(/^\d+\.\d{2}$/);
    }
  });

  it("NEVER includes checkout info or any secret — a register row cannot drive a checkout", async () => {
    const { service } = buildEnv(ROWS);
    const row = (await service.findAllRegister({})).data[0] as unknown as Record<string, unknown>;
    const keys = Object.keys(row).sort();
    expect(keys).toEqual([
      "paymentId",
      "orderId",
      "amount",
      "currency",
      "status",
      "provider",
      "providerPaymentId",
      "providerOrderId",
      "providerRefundId",
      "refundedAt",
      "refundAmount",
      "refundCurrency",
      "createdAt",
      "updatedAt",
    ].sort());

    // No checkout envelope (keyId / razorpay order / amount intent).
    expect(row.checkout).toBeUndefined();
    expect(JSON.stringify(row)).not.toMatch(/keyId|key_secret|checkout|signature|webhook|credential/i);
  });
});