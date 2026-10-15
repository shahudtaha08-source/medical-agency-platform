import { NotFoundException } from "@nestjs/common";
import { Prisma, Role } from "@prisma/client";
import { CreditNoteError, CreditNotesService } from "./credit-notes.service";
import { financialYearFor } from "./credit-note-numbering";
import type { PrismaService } from "../prisma/prisma.service";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * CreditNotesService (Phase 5.9 — Credit Note Foundation).
 *
 * In-memory unit tests with an access-tracking Prisma proxy. The credit note
 * is a PURE VERBATIM reversal of the frozen invoice + refunded payment rows —
 * no GST math runs here, so the fixtures carry the (already-engine-verified)
 * invoice totals and the tests assert EXACT copies.
 *
 * EXERCISES (the 39+ point Phase 5.9 test matrix):
 *   - happy path + correct total (=== refunded payment amount) + verbatim tax
 *     reversal (document + per line) + frozen header/copy assertions
 *   - separate CN/{FY}/{seq} numbering, DB-backed sequence, idempotency,
 *     concurrency (P2002), one credit note per refund, one number per FY
 *   - every controlled failure mode (non-refunded, MANUAL provider, missing
 *     refund metadata, refund-amount mismatch, missing invoice, incomplete
 *     invoice, PENDING config, missing seller profile, currency mismatch,
 *     invoice-vs-refund mismatch, missing payment/order) — a credit note is
 *     NEVER created with a default amount/rate/mode or rounding drift
 *   - immutability, domain isolation, single-transaction, read-only contract
 */

const NOW = new Date("2026-09-23T00:00:00Z");

function decimal(value: string | number): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

function customerUser(id: number): AuthenticatedUser {
  return { id, email: "customer@example.com", role: Role.CUSTOMER, fullName: "Customer", phone: null, isActive: true };
}

function staffUser(): AuthenticatedUser {
  return { id: 1, email: "staff@example.com", role: Role.STAFF, fullName: "Staff", phone: null, isActive: true };
}

function adminUser(): AuthenticatedUser {
  return { id: 2, email: "admin@example.com", role: Role.ADMIN, fullName: "Admin", phone: null, isActive: true };
}

/**
 * A COMPLETE, authoritative Phase 5.8 full-refund payment row: REFUNDED,
 * RAZORPAY, full refund metadata, refundAmount === amount (130.00 INR).
 */
function paymentFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 501,
    orderId: 7,
    amount: decimal("130.00"),
    currency: "INR",
    status: "REFUNDED",
    provider: "RAZORPAY",
    providerPaymentId: "pay_capture_1",
    providerOrderId: "order_mock_1",
    providerRefundId: "rfnd_mock_1",
    refundedAt: NOW,
    refundAmount: decimal("130.00"),
    refundCurrency: "INR",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/**
 * A frozen INCLUSIVE invoice whose totalAmount (130.00) reconciles EXACTLY
 * with the payment amount — the ONLY tax mode in which an already-issued
 * invoice can reconcile with a money-refund on this platform.
 */
function invoiceFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 11,
    orderId: 7,
    invoiceNumber: "INV/2026-27/000123",
    financialYear: "2026-27",
    invoiceDate: NOW,
    taxMode: "INCLUSIVE",
    currency: "INR",
    sellerLegalName: "Acme Chemists Pvt Ltd",
    sellerTradeName: "Acme Chemists",
    sellerGstin: "27SNAP1234F1Z5",
    sellerPan: "SNAPF1234F",
    sellerAddressLine1: "12 MG Road",
    sellerAddressLine2: null,
    sellerCity: "Pune",
    sellerState: "Maharashtra",
    sellerStateCode: "27",
    sellerPincode: "411001",
    buyerFullName: "Rahul Sharma",
    buyerBusinessName: "Rahul Traders",
    buyerGstin: "29SNAP1234F1Z7",
    buyerEmail: "rahul@example.com",
    buyerPhone: "+919876543210",
    buyerAddressLine1: "Flat 12, Sunrise Apartments",
    buyerAddressLine2: null,
    buyerCity: "Bengaluru",
    buyerState: "Karnataka",
    buyerStateCode: "29",
    buyerPincode: "560001",
    placeOfSupplyState: "Maharashtra",
    placeOfSupplyStateCode: "27",
    grossAmount: decimal("130.00"),
    taxableAmount: decimal("113.32"),
    cgstAmount: decimal("8.35"),
    sgstAmount: decimal("8.33"),
    igstAmount: decimal("0.00"),
    cessAmount: decimal("0.00"),
    totalTax: decimal("16.68"),
    totalAmount: decimal("130.00"),
    paymentId: 501,
    // Two INCLUSIVE-carved lines whose components sum exactly to the
    // document totals (taxable 84.75 + 28.57 = 113.32; cgst 7.64 + 0.71 =
    // 8.35; sgst 7.62 + 0.71 = 8.33; total tax 15.26 + 1.42 = 16.68;
    // lineTotal 100.01 + 29.99 = 130.00).
    items: [
      { id: 1, invoiceId: 11, medicineId: 101, medicineName: "Paracetamol 500", manufacturerName: "Acme Pharma", packSize: "10 Tablets", hsnCode: "3004", quantity: 2, unitPrice: decimal("50.00"), taxability: "TAXABLE", gstRate: decimal("18.00"), cessRate: null, taxableAmount: decimal("84.75"), cgstAmount: decimal("7.64"), sgstAmount: decimal("7.62"), igstAmount: decimal("0.00"), cessAmount: decimal("0.00"), totalTax: decimal("15.26"), lineTotal: decimal("100.01") },
      { id: 2, invoiceId: 11, medicineId: 202, medicineName: "Amoxicillin 250", manufacturerName: "Beta Labs", packSize: "Capsules", hsnCode: "3005", quantity: 1, unitPrice: decimal("30.00"), taxability: "TAXABLE", gstRate: decimal("5.00"), cessRate: null, taxableAmount: decimal("28.57"), cgstAmount: decimal("0.71"), sgstAmount: decimal("0.71"), igstAmount: decimal("0.00"), cessAmount: decimal("0.00"), totalTax: decimal("1.42"), lineTotal: decimal("29.99") },
    ],
    ...overrides,
  };
}

function orderFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 7,
    userId: 5,
    status: "COMPLETED",
    subtotal: "130.00",
    invoice: invoiceFixture(),
    ...overrides,
  };
}

const sellerFixture = { pricingTaxMode: "INCLUSIVE" };

interface EnvOptions {
  /** Payments by id. Defaults to { 501: paymentFixture() }. */
  paymentsById?: Record<number, Record<string, unknown> | null>;
  /** Orders by id (own their invoice). Defaults to { 7: orderFixture() }. */
  ordersById?: Record<number, Record<string, unknown> | null>;
  seller?: Record<string, unknown> | null;
  /** Pre-seeded FY counters (lastSequence values). */
  counters?: Record<string, number>;
  /** P2002 winner injected for the concurrent-duplicate test. */
  winner?: Record<string, unknown> | null;
}

function buildEnv(options: EnvOptions = {}) {
  const {
    paymentsById = { 501: paymentFixture() },
    ordersById = { 7: orderFixture() },
    seller = sellerFixture,
    counters = {},
    winner = null,
  } = options;

  const accessed = new Set<string>();
  const storedCreditNotes = new Map<number, Record<string, unknown>>();
  const createCalls: Array<{ data: Record<string, unknown> }> = [];
  const counterValues: Record<string, number> = { ...counters };
  let creditNoteFindCalls = 0;

  const creditNoteNumberCounterTarget = {
    upsert: jest.fn(async ({ where }: { where: { financialYear: string } }): Promise<{ lastSequence: number }> => {
      const next = (counterValues[where.financialYear] ?? 0) + 1;
      counterValues[where.financialYear] = next;
      return { lastSequence: next };
    }),
  };

  const creditNoteTarget = {
    findUnique: jest.fn(async ({ where }: { where: { paymentId: number } }) => {
      creditNoteFindCalls += 1;
      if (winner && creditNoteFindCalls >= 2) return winner;
      return storedCreditNotes.get(where.paymentId) ?? null;
    }),
    findFirst: jest.fn(async ({ where }: { where: { orderId: number } }) => {
      for (const cn of storedCreditNotes.values()) {
        if (cn.orderId === where.orderId) return cn;
      }
      return null;
    }),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      createCalls.push({ data });
      const nested = (data.items as { create: Array<Record<string, unknown>> })?.create ?? [];
      const items = nested.map((item, i) => ({ id: i + 1, creditNoteId: 1, invoiceId: data.invoiceId, ...item }));
      const cn = {
        id: 1,
        paymentId: data.paymentId,
        orderId: data.orderId,
        invoiceId: data.invoiceId,
        ...data,
        createdAt: NOW,
        updatedAt: NOW,
        items,
      };
      delete (cn as Record<string, unknown>).items; // items is the nested create payload
      storedCreditNotes.set(data.paymentId as number, { ...cn, items });
      return storedCreditNotes.get(data.paymentId as number)!;
    }),
  };

  const paymentTarget = {
    findUnique: jest.fn(async ({ where }: { where: { id: number } }) => {
      const key = (where as { id?: number })?.id ?? (where as { orderId?: number })?.orderId;
      const direct = paymentsById[key as number] ?? null;
      if (direct) return direct;
      for (const p of Object.values(paymentsById)) {
        if (p && (p as { orderId: number }).orderId === key) return p;
      }
      return null;
    }),
  };

  const orderTarget = {
    findFirst: jest.fn(async ({ where }: { where: { id: number; userId: number } }) => {
      const ord = ordersById[where.id] ?? null;
      return ord && ord.userId === where.userId ? ord : null;
    }),
    findUnique: jest.fn(async ({ where }: { where: { id: number } }) => ordersById[where.id] ?? null),
  };

  const businessProfileTarget = {
    findUnique: jest.fn(async () => seller ?? null),
  };

  const clauseTargets: Record<string, unknown> = {
    $queryRaw: jest.fn(async (_tag: TemplateStringsArray, paymentId: number) =>
      paymentsById[paymentId] != null ? [{ id: paymentId }] : [],
    ),
    payment: paymentTarget,
    order: orderTarget,
    businessProfile: businessProfileTarget,
    creditNoteNumberCounter: creditNoteNumberCounterTarget,
    creditNote: creditNoteTarget,
  };

  const tx = new Proxy(clauseTargets, {
    get(target, prop) {
      if (typeof prop === "string") accessed.add(prop);
      return (target as Record<string, unknown>)[prop as string];
    },
  });

  const prisma = {
    $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    payment: paymentTarget,
    order: orderTarget,
    creditNote: creditNoteTarget,
  };

  const service = new CreditNotesService(prisma as unknown as PrismaService);
  return {
    service,
    prisma,
    tx: clauseTargets,
    accessed,
    getStored: (paymentId: number) => storedCreditNotes.get(paymentId) ?? null,
    getCreateCalls: () => creditNoteTarget.create.mock.calls.length,
    getCreateData: () => createCalls[0]?.data ?? null,
    getUpsertCalls: () => creditNoteNumberCounterTarget.upsert.mock.calls.length,
    getCounterValues: () => ({ ...counterValues }),
  };
}

const P2002 = Object.assign(new Error("Unique constraint failed on the fields: (`payment_id`)"), { code: "P2002" });

describe("CreditNotesService — createCreditNoteForRefund (internal, transactional)", () => {
  it("1. creates a complete frozen credit note whose total reconciles EXACTLY with the refunded payment amount", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(cn.orderId).toBe(7);
    expect(cn.paymentId).toBe(501);
    expect(cn.invoiceId).toBe(11);
    expect(cn.currency).toBe("INR");
    expect((cn as { totalAmount: string }).totalAmount).toBe("130.00"); // === payment.amount === refundAmount
    expect(env.prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("2. REVERSES the frozen invoice tax verbatim (cgst/sgst/igst/cess/totalTax — exact copy, zero recalculation)", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(cn.taxMode).toBe("INCLUSIVE");
    expect((cn as { grossAmount: string }).grossAmount).toBe("130.00");
    expect((cn as Record<string, string>).taxableAmount).toBe("113.32");
    expect((cn as Record<string, string>).cgstAmount).toBe("8.35");
    expect((cn as Record<string, string>).sgstAmount).toBe("8.33");
    expect((cn as Record<string, string>).igstAmount).toBe("0.00");
    expect((cn as Record<string, string>).cessAmount).toBe("0.00");
    expect((cn as Record<string, string>).totalTax).toBe("16.68");
    // totalAmount === taxable + totalTax (document invariant preserved)
    expect(new Prisma.Decimal(cn.taxableAmount as string).plus(cn.totalTax as string).toFixed(2)).toBe(
      (cn.totalAmount as string).toString(),
    );
  });

  it("3. every reversed LINE carries the original invoice line's tax components verbatim", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;
    const items = cn.items as Array<Record<string, unknown>>;

    expect(items).toHaveLength(2);
    expect(items[0].invoiceItemId).toBe(1);
    expect(items[0].taxableAmount).toBe("84.75");
    expect(items[0].cgstAmount).toBe("7.64");
    expect(items[0].sgstAmount).toBe("7.62");
    expect(items[0].totalTax).toBe("15.26");
    expect(items[0].lineTotal).toBe("100.01");
    expect(items[1].cgstAmount).toBe("0.71");
    expect(items[1].sgstAmount).toBe("0.71");
    expect(items[1].totalTax).toBe("1.42");
    expect(items[1].lineTotal).toBe("29.99");

    const sumLine = (pick: (it: Record<string, unknown>) => string) =>
      items.reduce((acc, it) => acc.plus(new Prisma.Decimal(pick(it))), new Prisma.Decimal(0)).toFixed(2);
    expect(sumLine((it) => it.lineTotal as string)).toBe("130.00");
  });

  it("4. header references the ORIGINAL invoice + payment + order (historical refs, frozen)", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(cn.originalInvoiceNumber).toBe("INV/2026-27/000123");
    expect(cn.originalInvoiceDate).toBe(NOW);
    expect(cn.invoiceId).toBe(11);
    expect(cn.orderId).toBe(7);
    expect(cn.paymentId).toBe(501);
  });

  it("5. numbering uses the SEPARATE CN/{FY}/{seq:06d} series — first sequence is 1", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;
    const fy = financialYearFor(new Date());

    expect(cn.creditNoteNumber).toBe(`CN/${fy}/000001`);
    expect(cn.financialYear).toBe(fy);
    expect(env.getCounterValues()[fy]).toBe(1);
    expect(env.getUpsertCalls()).toBe(1);
  });

  it("6. DB-backed sequence advances across credit notes in the same financial year (numbers never collide)", async () => {
    const env = buildEnv({
      seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" },
      paymentsById: { 501: paymentFixture(), 502: paymentFixture({ id: 502, orderId: 8 }) },
      ordersById: {
        7: orderFixture(),
        8: orderFixture({ id: 8, userId: 9, invoice: invoiceFixture({ id: 12, orderId: 8, invoiceNumber: "INV/2026-27/000124", paymentId: 502 }) }),
      },
    });
    const fy = financialYearFor(new Date());

    const first = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;
    const second = (await env.service.createCreditNoteForRefund(502)) as Record<string, unknown>;

    expect(first.creditNoteNumber).toBe(`CN/${fy}/000001`);
    expect(second.creditNoteNumber).toBe(`CN/${fy}/000002`);
    expect(env.getCounterValues()[fy]).toBe(2);
  });

  it("7. sequential duplicate is IDEMPOTENT — returns the existing credit note, allocates no new number", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const first = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;
    const second = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(second.paymentId).toBe(first.paymentId);
    expect(second.creditNoteNumber).toBe(first.creditNoteNumber);
    expect(env.getCreateCalls()).toBe(1); // second call short-circuits on the existing row
    expect(env.getUpsertCalls()).toBe(1); // no second number was allocated
  });

  it("8. concurrent duplicate resolves to the winner's row via the unique-payment path (one credit note per refund)", async () => {
    const winner = {
      id: 1,
      paymentId: 501,
      orderId: 7,
      invoiceId: 11,
      creditNoteNumber: "CN/2026-27/000001",
      financialYear: "2026-27",
      reason: "Full refund of the invoice amount",
      totalAmount: decimal("130.00"),
      items: [{ id: 1, creditNoteId: 1, invoiceItemId: 1, medicineId: 101, medicineName: "Paracetamol 500", lineTotal: "100.01" }],
    };
    const env = buildEnv({ winner, seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });

    (env.tx.creditNote.create as jest.Mock).mockImplementationOnce(() => {
      throw P2002;
    });

    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(cn.paymentId).toBe(501);
    expect(cn.creditNoteNumber).toBe("CN/2026-27/000001");
    expect((cn as { items: Array<{ creditNoteId: number }> }).items[0].creditNoteId).toBe(1);
    expect(env.getCreateCalls()).toBe(1);
  });

  it("9. financialYear is derived from the server issuedAt (no client input anywhere)", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(cn.issuedAt).toBeInstanceOf(Date);
    expect(cn.financialYear).toBe(financialYearFor(cn.issuedAt as Date));
  });

  it("10. the reason is the fixed FULL-REFUND reason set by the service (never client-supplied)", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    await env.service.createCreditNoteForRefund(501);
    const data = env.getCreateData();

    expect((data as Record<string, unknown>).reason).toBe("Full refund of the invoice amount");
  });

  it("11. seller identity comes from the FROZEN invoice copy, never the live BusinessProfile", async () => {
    const env = buildEnv({ seller: { pricingTaxMode: "INCLUSIVE" } });
    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(cn.sellerGstin).toBe("27SNAP1234F1Z5");
    expect(cn.sellerLegalName).toBe("Acme Chemists Pvt Ltd");
    expect(cn.sellerCity).toBe("Pune");
    expect(cn.sellerStateCode).toBe("27");
  });

  it("12. buyer + place of supply come from the frozen invoice copy (never a live profile read)", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const cn = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(cn.buyerFullName).toBe("Rahul Sharma");
    expect(cn.buyerGstin).toBe("29SNAP1234F1Z7");
    expect(cn.placeOfSupplyState).toBe("Maharashtra");
    expect(cn.placeOfSupplyStateCode).toBe("27");
  });

  it("13. non-refunded payment → CreditNoteError PAYMENT_NOT_REFUNDED, NOTHING written", async () => {
    const env = buildEnv({ paymentsById: { 501: paymentFixture({ status: "SUCCEEDED" }) } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "PAYMENT_NOT_REFUNDED" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("14. MANUAL provider → CreditNoteError UNSUPPORTED_PROVIDER (no valid invoice/refund relationship)", async () => {
    const env = buildEnv({ paymentsById: { 501: paymentFixture({ provider: "MANUAL" }) } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "UNSUPPORTED_PROVIDER" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("15. REFUNDED payment with missing refund metadata → CreditNoteError REFUND_METADATA_INCOMPLETE", async () => {
    const env = buildEnv({ paymentsById: { 501: paymentFixture({ providerRefundId: null }) } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "REFUND_METADATA_INCOMPLETE" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("16. refund that is not the FULL payment amount → CreditNoteError REFUND_AMOUNT_MISMATCH", async () => {
    const env = buildEnv({ paymentsById: { 501: paymentFixture({ refundAmount: decimal("100.00") }) } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "REFUND_AMOUNT_MISMATCH" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("17. refund currency differing from payment currency → CreditNoteError CURRENCY_MISMATCH", async () => {
    const env = buildEnv({ paymentsById: { 501: paymentFixture({ refundCurrency: "USD" }) } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "CURRENCY_MISMATCH" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("18. order missing → CreditNoteError ORDER_NOT_FOUND", async () => {
    const env = buildEnv({ ordersById: {} });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("19. no issued invoice → CreditNoteError INVOICE_NOT_FOUND (a credit note only reverses an existing invoice)", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ invoice: null }) } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "INVOICE_NOT_FOUND" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("20. incomplete invoice (no line items) → CreditNoteError INVALID_INVOICE", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ invoice: invoiceFixture({ items: [] }) }) } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "INVALID_INVOICE" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("21. pending business/tax configuration → CreditNoteError PENDING_TAX_MODE (never defaults)", async () => {
    const env = buildEnv({ seller: { pricingTaxMode: "PENDING" } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "PENDING_TAX_MODE" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("22. missing seller business profile → CreditNoteError MISSING_SELLER_PROFILE", async () => {
    const env = buildEnv({ seller: null });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "MISSING_SELLER_PROFILE" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("23. invoice currency differing from payment currency → CreditNoteError CURRENCY_MISMATCH", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ invoice: invoiceFixture({ currency: "USD" }) }) } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "CURRENCY_MISMATCH" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("24. invoice total NOT reconciling with the refunded payment amount → CreditNoteError INVOICE_REFUND_MISMATCH (fail closed, no invented difference)", async () => {
    // EXCLUSIVE invoice total = 149.50 while the money refunded was 130.00:
    // the platform's refund-reconciliation contract cannot reconcile them, so
    // a credit note is NEVER produced with a guessed/partial amount.
    const env = buildEnv({
      ordersById: {
        7: orderFixture({
          invoice: invoiceFixture({
            taxMode: "EXCLUSIVE",
            grossAmount: decimal("130.00"),
            taxableAmount: decimal("130.00"),
            cgstAmount: decimal("9.75"),
            sgstAmount: decimal("9.75"),
            totalTax: decimal("19.50"),
            totalAmount: decimal("149.50"),
          }),
        }),
      },
    });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "INVOICE_REFUND_MISMATCH" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("25. payment row absent → CreditNoteError PAYMENT_NOT_FOUND (lock finds no row)", async () => {
    const env = buildEnv({ paymentsById: {} });

    await expect(env.service.createCreditNoteForRefund(999)).rejects.toMatchObject({ code: "PAYMENT_NOT_FOUND" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("26. a failed creation (PENDING tax mode) writes NOTHING — no counter allocation leak", async () => {
    const env = buildEnv({ seller: { pricingTaxMode: "PENDING" } });

    await expect(env.service.createCreditNoteForRefund(501)).rejects.toMatchObject({ code: "PENDING_TAX_MODE" });
    expect(env.getUpsertCalls()).toBe(0);
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getCounterValues()).toEqual({});
  });

  it("27. runs entirely inside ONE transaction", async () => {
    const env = buildEnv();
    await env.service.createCreditNoteForRefund(501);
    expect(env.prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe("CreditNotesService — createForOrder (STAFF/ADMIN create entry point)", () => {
  it("28. resolves the order's payment and delegates to the internal idempotent core", async () => {
    const env = buildEnv();
    const cn = (await env.service.createForOrder(7)) as Record<string, unknown>;

    expect(cn.paymentId).toBe(501);
    expect(cn.creditNoteNumber).toMatch(/^CN\//);
  });

  it("29. an order with NO payment → NotFoundException", async () => {
    const env = buildEnv({ paymentsById: {} });

    await expect(env.service.createForOrder(7)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe("CreditNotesService — findByOrder (read-only, stored values)", () => {
  it("30. CUSTOMER sees only their own order's stored credit note (with items, as stored)", async () => {
    const env = buildEnv();
    await env.service.createCreditNoteForRefund(501);

    const cn = (await env.service.findByOrder(7, customerUser(5))) as Record<string, unknown>;

    expect(cn.paymentId).toBe(501);
    expect((cn as { items: unknown[] }).items).toHaveLength(2);
    expect((cn as { totalAmount: string }).totalAmount).toBe("130.00");
    expect(env.getCreateCalls()).toBe(1);
  });

  it("31. CUSTOMER requesting ANOTHER customer's order → 404 (no existence leak)", async () => {
    const env = buildEnv();
    await env.service.createCreditNoteForRefund(501);

    await expect(env.service.findByOrder(7, customerUser(99))).rejects.toBeInstanceOf(NotFoundException);
  });

  it("32. CUSTOMER requesting a nonexistent order → 404; STAFF/ADMIN too", async () => {
    const env = buildEnv();

    await expect(env.service.findByOrder(999, customerUser(5))).rejects.toBeInstanceOf(NotFoundException);
    await expect(env.service.findByOrder(999, staffUser())).rejects.toBeInstanceOf(NotFoundException);
    await expect(env.service.findByOrder(999, adminUser())).rejects.toBeInstanceOf(NotFoundException);
  });

  it("33. STAFF/ADMIN see any order's credit note; an order without one returns null (200)", async () => {
    const env = buildEnv({
      ordersById: { 7: orderFixture(), 8: orderFixture({ id: 8, userId: 9, invoice: invoiceFixture({ id: 12, orderId: 8 }) }) },
    });
    await env.service.createCreditNoteForRefund(501);

    const staff = (await env.service.findByOrder(7, staffUser())) as Record<string, unknown>;
    expect(staff.paymentId).toBe(501);

    const admin = (await env.service.findByOrder(7, adminUser())) as Record<string, unknown>;
    expect(admin.paymentId).toBe(501);

    // Order 8 has no credit note yet — read only, no creation on read.
    expect(await env.service.findByOrder(8, staffUser())).toBeNull();
    expect(env.getCreateCalls()).toBe(1);
  });

  it("34. the read never creates anything (no new number, no new rows)", async () => {
    const env = buildEnv();
    await env.service.findByOrder(7, staffUser());
    await env.service.findByOrder(7, customerUser(5));

    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });
});

describe("CreditNotesService — immutability / domain isolation", () => {
  it("35. there is NO update/delete/void/cancel method — credit notes can never be edited or removed", () => {
    const service = new CreditNotesService({} as PrismaService);
    const proto = Object.getPrototypeOf(service) as object;
    const own = Object.getOwnPropertyNames(proto);
    expect(own).toContain("createCreditNoteForRefund");
    expect(own).toContain("createForOrder");
    expect(own).toContain("findByOrder");
    expect(own).not.toContain("update");
    expect(own).not.toContain("delete");
    expect(own).not.toContain("remove");
    expect(own).not.toContain("void");
    expect(own).not.toContain("cancel");
  });

  it("36. creation touches ONLY creditNote / payment / order / businessProfile / creditNoteNumberCounter / $queryRaw — never live profiles, classifications, inventory, or the invoice table directly", async () => {
    const env = buildEnv();
    await env.service.createCreditNoteForRefund(501);

    for (const forbidden of [
      "invoice",
      "customerBillingProfile",
      "medicineTaxClassification",
      "shopMedicine",
      "medicine",
      "inventoryBatch",
      "stockMovement",
      "cart",
      "cartItem",
      "supplier",
      "razorpay",
      "invoiceNumberCounter",
    ]) {
      expect(env.accessed.has(forbidden)).toBe(false);
    }
    // The invoice is read via order.invoice include — never a separate hit.
    for (const required of ["creditNote", "payment", "order", "businessProfile", "creditNoteNumberCounter", "$queryRaw"]) {
      expect(env.accessed.has(required)).toBe(true);
    }
    expect(env.accessed.size).toBe(6);
  });

  it("37. changing the live seller/classification AFTER creation does NOT alter the frozen credit note", async () => {
    const env = buildEnv();
    const before = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    // The seller later changes tax mode; nothing live is re-read.
    const profileTarget = env.tx.businessProfile as { findUnique: jest.Mock };
    profileTarget.findUnique = jest.fn(async () => ({ pricingTaxMode: "EXCLUSIVE" }));

    const after = (await env.service.createCreditNoteForRefund(501)) as Record<string, unknown>;

    expect(after.paymentId).toBe(before.paymentId);
    expect(after.creditNoteNumber).toBe(before.creditNoteNumber);
    expect((after as { totalAmount: string }).totalAmount).toBe((before as { totalAmount: string }).totalAmount);
    expect(env.getCreateCalls()).toBe(1); // no rewrite
  });
});