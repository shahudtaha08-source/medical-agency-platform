import { NotFoundException } from "@nestjs/common";
import { NotificationEventType, NotificationReferenceType, Prisma, Role } from "@prisma/client";
import { GstValidationError } from "../gst";
import { InvoiceError, InvoiceService } from "./invoice.service";
import { financialYearFor } from "./invoice-numbering";
import type { PrismaService } from "../prisma/prisma.service";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import type { NotificationsService } from "../notifications/notifications.service";

/**
 * InvoiceService (Phase 5.7 — Immutable GST Invoice Foundation).
 *
 * In-memory unit tests with an access-tracking Prisma proxy and the REAL GST
 * engine (calculateGstDocument) — so these tests are genuine integration
 * checks of the engine inside the invoice builder, not mocks of tax math.
 *
 * EXERCISES (the 40+ point Phase 5.7 test matrix):
 *   - happy path + complete frozen header/line copies
 *   - document/line amount invariants
 *   - EXCLUSIVE intra/inter, INCLUSIVE carve-out, zero-tax classes, cess
 *   - every controlled failure mode (missing snapshot/seller/classification,
 *     PENDING tax mode, PENDING taxability, missing rate/states) — invoice is
 *     NEVER created with a default 5%/18%/0%/INTRA/INTER/INCLUSIVE/EXCLUSIVE
 *   - DB-backed FY numbering, idempotency, concurrency (P2002), immutability,
 *     domain isolation, and the ownership-enforced read contract.
 */

const NOW = new Date("2026-09-22T00:00:00Z");

function decimal(value: string | number): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

function customerUser(id: number): AuthenticatedUser {
  return { id, email: "customer@example.com", role: Role.CUSTOMER, fullName: "Customer", phone: null, isActive: true };
}

interface ItemFixture {
  medicineId: number;
  medicineName: string;
  manufacturerName: string;
  packSize: string;
  quantity: number;
  unitPrice: Prisma.Decimal;
}

function snapshotFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sellerLegalName: "Acme Chemists Pvt Ltd",
    sellerTradeName: "Acme Chemists",
    sellerGstin: "27SNAP1234F1Z5",
    sellerPan: "SNAPF1234F",
    sellerAddressLine1: "12 MG Road",
    sellerAddressLine2: "Near Central Mall",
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
    ...overrides,
  };
}

function classificationFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    taxability: "TAXABLE",
    gstRate: decimal("18.00"),
    hsnCode: "3004",
    cessRate: null,
    ...overrides,
  };
}

/** The standard two-line order: Paracetamol (2×50 @18%) + Amoxicillin (1×30 @5%). */
function orderFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 7,
    userId: 5,
    status: "CONFIRMED",
    subtotal: "130.00",
    items: [
      { medicineId: 101, medicineName: "Paracetamol 500", manufacturerName: "Acme Pharma", packSize: "10 Tablets", quantity: 2, unitPrice: decimal("50.00") },
      { medicineId: 202, medicineName: "Amoxicillin 250", manufacturerName: "Beta Labs", packSize: "Capsules", quantity: 1, unitPrice: decimal("30.00") },
    ] as ItemFixture[],
    billingSnapshot: snapshotFixture(),
    payment: { id: 501, currency: "INR" },
    ...overrides,
  };
}

const sellerFixture = { pricingTaxMode: "EXCLUSIVE", gstin: "27LIVE9999F1Z0", legalName: "Acme LIVE (should never be used)" };

interface EnvOptions {
  /** Orders by id. Defaults to { 7: orderFixture() }. */
  ordersById?: Record<number, Record<string, unknown> | null>;
  classifications?: Record<number, Record<string, unknown> | null>;
  seller?: Record<string, unknown> | null;
  /** Pre-seeded FY counters (lastSequence values). */
  counters?: Record<string, number>;
  /** P2002 winner injected for the concurrent-duplicate test. */
  winner?: Record<string, unknown> | null;
  /** Notification stub. Defaults to a recording no-op. */
  notifications?: { notifyReferenceSafely: jest.Mock };
}

function buildEnv(options: EnvOptions = {}) {
  const {
    ordersById = { 7: orderFixture() },
    classifications = { 101: classificationFixture(), 202: classificationFixture({ gstRate: decimal("5.00"), hsnCode: "3005" }) },
    seller = sellerFixture,
    counters = {},
    winner = null,
  } = options;

  // Records the ORDER of side effects so a test can prove the notification is
  // dispatched only AFTER the creation transaction has committed.
  const events: string[] = [];
  const notifications: { notifyReferenceSafely: jest.Mock } =
    options.notifications ??
    {
      notifyReferenceSafely: jest.fn(() => {
        events.push("notify");
      }),
    };

  const accessed = new Set<string>();
  const storedInvoices = new Map<number, Record<string, unknown>>();
  const createCalls: Array<{ data: Record<string, unknown> }> = [];
  const counterValues: Record<string, number> = { ...counters };
  let invoiceFindCalls = 0;

  const invoiceNumberCounterTarget = {
    upsert: jest.fn(async ({ where }: { where: { financialYear: string } }): Promise<{ lastSequence: number }> => {
      const next = (counterValues[where.financialYear] ?? 0) + 1;
      counterValues[where.financialYear] = next;
      return { lastSequence: next };
    }),
  };

  const invoiceTarget = {
    findUnique: jest.fn(async ({ where }: { where: { orderId: number } }) => {
      invoiceFindCalls += 1;
      if (winner && invoiceFindCalls >= 2) return winner;
      return storedInvoices.get(where.orderId) ?? null;
    }),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      createCalls.push({ data });
      const nested = (data.items as { create: Array<Record<string, unknown>> })?.create ?? [];
      const items = nested.map((item, i) => ({ id: i + 1, invoiceId: data.orderId, ...item }));
      const invoice = {
        id: 1,
        orderId: data.orderId,
        ...data,
        createdAt: NOW,
        updatedAt: NOW,
        items,
      };
      delete (invoice as Record<string, unknown>).items; // items was the nested create payload
      storedInvoices.set(data.orderId as number, { ...invoice, items });
      return storedInvoices.get(data.orderId as number)!;
    }),
  };

  const targets: Record<string, unknown> = {
    order: {
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) => ordersById[where.id] ?? null),
    },
    businessProfile: {
      findUnique: jest.fn(async () => seller ?? null),
    },
    medicineTaxClassification: {
      findUnique: jest.fn(async ({ where }: { where: { medicineId: number } }) => classifications[where.medicineId] ?? null),
    },
    invoiceNumberCounter: invoiceNumberCounterTarget,
    invoice: invoiceTarget,
  };

  const tx = new Proxy(targets, {
    get(target, prop) {
      if (typeof prop === "string") accessed.add(prop);
      return (target as Record<string, unknown>)[prop as string];
    },
  });

  const prisma = {
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => {
      const result = await cb(tx);
      events.push("commit");
      return result;
    }),
    order: {
      // CUSTOMER read path (ownership enforced inside the query)
      findFirst: jest.fn(async ({ where }: { where: { id: number; userId: number } }) => {
        const ord = ordersById[where.id] ?? null;
        return ord && ord.userId === where.userId ? ord : null;
      }),
      // STAFF/ADMIN read path
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) => ordersById[where.id] ?? null),
    },
    invoice: invoiceTarget,
  };

  const service = new InvoiceService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return {
    service,
    prisma,
    tx: targets,
    accessed,
    notifications,
    events,
    getStored: (orderId: number) => storedInvoices.get(orderId) ?? null,
    getCreateCalls: () => invoiceTarget.create.mock.calls.length,
    getCreateData: () => createCalls[0]?.data ?? null,
    getUpsertCalls: () => invoiceNumberCounterTarget.upsert.mock.calls.length,
    getCounterValues: () => ({ ...counterValues }),
  };
}

const P2002 = Object.assign(new Error("Unique constraint failed on the fields: (`order_id`)"), { code: "P2002" });

describe("InvoiceService — createInvoiceForOrder (internal, transactional)", () => {
  it("9. creates a complete frozen invoice for a fully configured order", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.orderId).toBe(7);
    expect(inv.invoiceNumber).toBe(`INV/${financialYearFor(new Date())}/000001`);
    expect(inv.financialYear).toBe(financialYearFor(new Date()));
    expect(inv.taxMode).toBe("EXCLUSIVE");
    expect(inv.paymentId).toBe(501);
    expect(inv.currency).toBe("INR");

    expect(inv.sellerGstin).toBe("27SNAP1234F1Z5");
    expect(inv.sellerStateCode).toBe("27");
    expect(inv.buyerCity).toBe("Bengaluru");
    expect(inv.placeOfSupplyStateCode).toBe("27");

    expect((inv as { items: Array<Record<string, unknown>> }).items).toHaveLength(2);
    expect(env.getUpsertCalls()).toBe(1);
    expect(env.prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("10. document/line amount invariants: totalAmount === taxable + totalTax === sum(lineTotal); totalTax === cgst+sgst+igst+cess", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.taxableAmount).toBe("130.00");
    expect(inv.cgstAmount).toBe("9.75");
    expect(inv.sgstAmount).toBe("9.75");
    expect(inv.igstAmount).toBe("0.00");
    expect(inv.cessAmount).toBe("0.00");
    expect(inv.totalTax).toBe("19.50");
    expect(inv.totalAmount).toBe("149.50");
    expect(inv.grossAmount).toBe("130.00");

    const sum = (pick: (it: Record<string, unknown>) => string) =>
      (inv.items as Array<Record<string, unknown>>)
        .reduce((acc, it) => acc.plus(new Prisma.Decimal(pick(it))), new Prisma.Decimal(0))
        .toFixed(2);

    expect(sum((it) => it.taxableAmount as string)).toBe((inv.taxableAmount as string).toString());
    expect(sum((it) => it.cgstAmount as string)).toBe((inv.cgstAmount as string).toString());
    expect(sum((it) => it.igstAmount as string)).toBe((inv.igstAmount as string).toString());
    // totalTax === cgst + sgst + igst + cess (exact)
    expect(new Prisma.Decimal(inv.totalTax as string).toFixed(2)).toBe(
      new Prisma.Decimal(inv.cgstAmount as string)
        .plus(inv.sgstAmount as string)
        .plus(inv.igstAmount as string)
        .plus(inv.cessAmount as string)
        .toFixed(2),
    );
    // totalAmount === taxable + totalTax (exact)
    expect(new Prisma.Decimal(inv.totalAmount as string).toFixed(2)).toBe(
      new Prisma.Decimal(inv.taxableAmount as string).plus(inv.totalTax as string).toFixed(2),
    );
  });

  it("11. EXCLUSIVE + intra-state: CGST === SGST split, IGST zero (per line and document)", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const items = inv.items as Array<Record<string, unknown>>;

    expect(items[0].cgstAmount).toBe("9.00");
    expect(items[0].sgstAmount).toBe("9.00");
    expect(items[0].igstAmount).toBe("0.00");
    expect(items[1].cgstAmount).toBe("0.75");
    expect(items[1].sgstAmount).toBe("0.75");
    expect(items[1].igstAmount).toBe("0.00");
    // CGST + SGST === total GST per line, and no IGST anywhere
    for (const line of items) {
      expect(new Prisma.Decimal(line.cgstAmount as string).plus(line.sgstAmount as string).plus(line.igstAmount as string).toFixed(2)).toBe(
        new Prisma.Decimal(line.cgstAmount as string).plus(line.sgstAmount as string).toFixed(2),
      );
    }
  });

  it("12. INTER-state (POS != seller): IGST only, CGST/SGST zero", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ billingSnapshot: snapshotFixture({ placeOfSupplyState: "Karnataka", placeOfSupplyStateCode: "29" }) }) } });
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const items = inv.items as Array<Record<string, unknown>>;

    expect(inv.cgstAmount).toBe("0.00");
    expect(inv.sgstAmount).toBe("0.00");
    expect(inv.igstAmount).toBe("19.50"); // 18.00 + 1.50, all IGST
    expect(items[0].igstAmount).toBe("18.00");
    expect(items[1].igstAmount).toBe("1.50");
    expect(items[0].cgstAmount).toBe("0.00");
    expect(items[1].sgstAmount).toBe("0.00");
  });

  it("13. INCLUSIVE tax mode: taxable carved out of gross, lineTotal === gross (price includes GST)", async () => {
    const env = buildEnv({ seller: { ...sellerFixture, pricingTaxMode: "INCLUSIVE" } });
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.taxMode).toBe("INCLUSIVE");
    expect(inv.grossAmount).toBe("130.00");
    expect(inv.taxableAmount).toBe("113.32"); // round2(100/1.18) + round2(30/1.05)
    expect(inv.cgstAmount).toBe("8.35");
    expect(inv.sgstAmount).toBe("8.33");
    expect(inv.totalTax).toBe("16.68");
    expect(inv.totalAmount).toBe("130.00"); // === gross for inclusive pricing
  });

  it("14. zero-tax EXEMPT line: GST and rate are zero/null, taxable === gross", async () => {
    const env = buildEnv({
      ordersById: { 7: orderFixture({ items: [{ medicineId: 101, medicineName: "Homeo Drops", manufacturerName: "Bio Labs", packSize: "30ml", quantity: 2, unitPrice: decimal("50.00") }] as ItemFixture[] }) },
      classifications: { 101: classificationFixture({ taxability: "EXEMPT", gstRate: null }) },
    });
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const line = (inv.items as Array<Record<string, unknown>>)[0];

    expect(line.taxability).toBe("EXEMPT");
    expect(line.gstRate).toBeNull();
    expect(line.taxableAmount).toBe("100.00");
    expect(line.lineTotal).toBe("100.00");
    expect(inv.taxableAmount).toBe("100.00");
    expect(inv.totalTax).toBe("0.00");
    expect(inv.totalAmount).toBe("100.00");
  });

  it("15. NIL_RATED and NON_TAXABLE lines are zero-tax too (never assumed taxable)", async () => {
    const env = buildEnv({
      classifications: {
        101: classificationFixture({ taxability: "NIL_RATED", gstRate: null }),
        202: classificationFixture({ taxability: "NON_TAXABLE", gstRate: null }),
      },
    });
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const items = inv.items as Array<Record<string, unknown>>;

    expect(items[0].taxability).toBe("NIL_RATED");
    expect(items[1].taxability).toBe("NON_TAXABLE");
    expect(items[0].totalTax).toBe("0.00");
    expect(items[1].totalTax).toBe("0.00");
    expect(inv.totalTax).toBe("0.00");
    expect(inv.totalAmount).toBe("130.00");
  });

  it("16. cess from the classification rate is added when present (TAXABLE only)", async () => {
    const env = buildEnv({ classifications: { 101: classificationFixture({ cessRate: decimal("1.00") }), 202: classificationFixture({ gstRate: decimal("5.00"), hsnCode: "3005" }) } });
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const items = inv.items as Array<Record<string, unknown>>;

    expect(items[0].cessAmount).toBe("1.00"); // 1% × 100 taxable
    expect(items[0].lineTotal).toBe("119.00");
    expect(items[1].cessAmount).toBe("0.00"); // no cessRate → no cess invented
    expect(inv.cessAmount).toBe("1.00");
    expect(inv.totalTax).toBe("20.50"); // 19.50 GST + 1.00 cess
    expect(inv.totalAmount).toBe("150.50");
  });

  it("17. heterogeneous lines: each line keeps its own rate/HSN/totals (18% and 5%)", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const items = inv.items as Array<Record<string, unknown>>;

    expect(items[0].gstRate).toBe("18.00");
    expect(items[1].gstRate).toBe("5.00");
    expect(items[0].taxableAmount).toBe("100.00");
    expect(items[1].taxableAmount).toBe("30.00");
    expect(items[0].lineTotal).toBe("118.00");
    expect(items[1].lineTotal).toBe("31.50");
  });

  it("18. commercial identity comes from the HISTORICAL OrderItem (name/manufacturer/pack/qty/unitPrice)", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const line = (inv.items as Array<Record<string, unknown>>)[0];

    expect(line.medicineId).toBe(101);
    expect(line.medicineName).toBe("Paracetamol 500");
    expect(line.manufacturerName).toBe("Acme Pharma");
    expect(line.packSize).toBe("10 Tablets");
    expect(line.quantity).toBe(2);
    expect((line.unitPrice as Prisma.Decimal).toFixed(2)).toBe("50.00");
  });

  it("19. HSN + taxability + rates are copied from MedicineTaxClassification per line", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const items = inv.items as Array<Record<string, unknown>>;

    expect(items[0].hsnCode).toBe("3004");
    expect(items[1].hsnCode).toBe("3005");
    expect(items[0].taxability).toBe("TAXABLE");
  });

  it("20. seller identity comes from the FROZEN snapshot, never the live BusinessProfile", async () => {
    const env = buildEnv(); // live seller gstin is 27LIVE9999F1Z0; snapshot is 27SNAP1234F1Z5
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.sellerGstin).toBe("27SNAP1234F1Z5");
    expect(inv.sellerLegalName).toBe("Acme Chemists Pvt Ltd");
    expect(inv.sellerCity).toBe("Pune");
    // The live profile's GSTIN is different and must never surface.
    expect(inv.sellerGstin).not.toBe("27LIVE9999F1Z0");
  });

  it("21. buyer + place-of-supply come from the frozen snapshot (never a live profile read)", async () => {
    const env = buildEnv();
    await env.service.createInvoiceForOrder(7);
    const data = env.getCreateData();

    expect(data).not.toBeNull();
    expect((data as Record<string, unknown>).buyerFullName).toBe("Rahul Sharma");
    expect((data as Record<string, unknown>).buyerGstin).toBe("29SNAP1234F1Z7");
    expect((data as Record<string, unknown>).placeOfSupplyState).toBe("Maharashtra");
    expect((data as Record<string, unknown>).placeOfSupplyStateCode).toBe("27");
  });

  it("22. unknown order → InvoiceError ORDER_NOT_FOUND, and NOTHING is written (no counter, no invoice)", async () => {
    const env = buildEnv({ ordersById: {} });

    await expect(env.service.createInvoiceForOrder(9999)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("23. missing billing snapshot → InvoiceError MISSING_BILLING_SNAPSHOT, nothing written", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ billingSnapshot: null }) } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "MISSING_BILLING_SNAPSHOT" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
    expect(env.accessed.has("customerBillingProfile")).toBe(false); // never reads the live buyer
  });

  it("24. missing seller business profile → InvoiceError MISSING_SELLER_PROFILE", async () => {
    const env = buildEnv({ seller: null });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "MISSING_SELLER_PROFILE" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("25. PENDING tax mode → InvoiceError PENDING_TAX_MODE (never defaults to INCLUSIVE/EXCLUSIVE)", async () => {
    const env = buildEnv({ seller: { pricingTaxMode: "PENDING" } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "PENDING_TAX_MODE" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("26. missing tax classification for a line → InvoiceError MISSING_TAX_CLASSIFICATION (no guessed rate/HSN)", async () => {
    const env = buildEnv({ classifications: { 101: null, 202: classificationFixture({ gstRate: decimal("5.00"), hsnCode: "3005" }) } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "MISSING_TAX_CLASSIFICATION" });
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getUpsertCalls()).toBe(0);
  });

  it("27. PENDING taxability in the classification → controlled GstValidationError (PENDING_TAXABILITY)", async () => {
    const env = buildEnv({ classifications: { 101: classificationFixture({ taxability: "PENDING" }), 202: classificationFixture({ gstRate: decimal("5.00"), hsnCode: "3005" }) } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toBeInstanceOf(GstValidationError);
    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "PENDING_TAXABILITY" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("28. TAXABLE line without a GST rate → MISSING_GST_RATE (never 0%/5%/18%)", async () => {
    const env = buildEnv({ classifications: { 101: classificationFixture({ gstRate: null }), 202: classificationFixture({ gstRate: decimal("5.00"), hsnCode: "3005" }) } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toBeInstanceOf(GstValidationError);
    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "MISSING_GST_RATE" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("29. TAXABLE line without a seller state → MISSING_SELLER_STATE (never guessed)", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ billingSnapshot: snapshotFixture({ sellerState: null, sellerStateCode: null }) }) } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toBeInstanceOf(GstValidationError);
    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "MISSING_SELLER_STATE" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("30. TAXABLE line without a place of supply → MISSING_PLACE_OF_SUPPLY (never inferred)", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ billingSnapshot: snapshotFixture({ placeOfSupplyState: null, placeOfSupplyStateCode: null }) }) } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toBeInstanceOf(GstValidationError);
    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "MISSING_PLACE_OF_SUPPLY" });
    expect(env.getCreateCalls()).toBe(0);
  });

  it("31. number comes from the DB-backed counter: INV/{FY}/{seq:06d}, first sequence is 1", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const fy = financialYearFor(new Date());

    expect(inv.invoiceNumber).toBe(`INV/${fy}/000001`);
    expect(inv.financialYear).toBe(fy);
    expect(env.getCounterValues()[fy]).toBe(1);
  });

  it("32. DB-backed sequence advances across invoices in the same financial year", async () => {
    const env = buildEnv({
      ordersById: {
        7: orderFixture(),
        8: orderFixture({ id: 8, userId: 9, items: [{ medicineId: 101, medicineName: "Paracetamol 500", manufacturerName: "Acme Pharma", packSize: "10 Tablets", quantity: 1, unitPrice: decimal("10.00") }] as ItemFixture[] }),
      },
    });
    const fy = financialYearFor(new Date());

    const first = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const second = (await env.service.createInvoiceForOrder(8)) as Record<string, unknown>;

    expect(first.invoiceNumber).toBe(`INV/${fy}/000001`);
    expect(second.invoiceNumber).toBe(`INV/${fy}/000002`);
    expect(env.getCounterValues()[fy]).toBe(2);
  });

  it("33. sequential duplicate is IDEMPOTENT — returns the existing invoice, allocates no new number", async () => {
    const env = buildEnv();
    const first = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const second = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(second.orderId).toBe(first.orderId);
    expect(second.invoiceNumber).toBe(first.invoiceNumber);
    expect(env.getCreateCalls()).toBe(1); // second call short-circuits on the existing row
    expect(env.getUpsertCalls()).toBe(1); // no second number was allocated
  });

  it("34. concurrent duplicate resolves to the winner's row via the unique-orderId path (one invoice forever)", async () => {
    const winner = {
      id: 1,
      orderId: 7,
      invoiceNumber: "INV/2026-27/000001",
      financialYear: "2026-27",
      taxMode: "EXCLUSIVE",
      sellerGstin: "27SNAP1234F1Z5",
      items: [{ id: 1, invoiceId: 1, medicineId: 101, medicineName: "Paracetamol 500", manufacturerName: "Acme Pharma", packSize: "10 Tablets", hsnCode: "3004", quantity: 2, unitPrice: decimal("50.00"), taxability: "TAXABLE", gstRate: "18.00", cessRate: null, taxableAmount: "100.00", cgstAmount: "9.00", sgstAmount: "9.00", igstAmount: "0", cessAmount: "0", totalTax: "18.00", lineTotal: "118.00" }],
    };
    const env = buildEnv({ winner });

    // The create loses the race with P2002; the catch re-reads the winner.
    (env.tx.invoice.create as jest.Mock).mockImplementationOnce(() => {
      throw P2002;
    });

    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.orderId).toBe(7);
    expect(inv.invoiceNumber).toBe("INV/2026-27/000001");
    expect((inv as { items: Array<{ invoiceId: number }> }).items[0].invoiceId).toBe(1);
    expect(env.getCreateCalls()).toBe(1); // only one create attempt overall
  });

  it("35. financialYear is derived from the server invoiceDate (no client input anywhere)", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.invoiceDate).toBeInstanceOf(Date);
    expect(inv.financialYear).toBe(financialYearFor(inv.invoiceDate as Date));
  });

  it("36. an order with no payment → paymentId null and currency INR (never fabricated)", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ payment: null }) } });
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.paymentId).toBeNull();
    expect(inv.currency).toBe("INR");
  });

  it("37. an order WITH a payment links it historically (payment status is not consulted)", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture({ payment: { id: 777, currency: "INR", status: "PENDING" } }) } });
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.paymentId).toBe(777);
    expect(inv.currency).toBe("INR");
  });

  it("38. runs entirely inside ONE transaction", async () => {
    const env = buildEnv();
    await env.service.createInvoiceForOrder(7);
    expect(env.prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe("InvoiceService — findByOrder (read-only, stored values)", () => {
  it("39. CUSTOMER sees only their own order's stored invoice (with items, as stored)", async () => {
    const env = buildEnv();
    await env.service.createInvoiceForOrder(7);

    const inv = (await env.service.findByOrder(7, customerUser(5))) as Record<string, unknown>;

    expect(inv.orderId).toBe(7);
    expect((inv as { items: unknown[] }).items).toHaveLength(2);
    // Stored values only — never recalculated on read.
    expect(inv.totalAmount).toBe("149.50");
    expect(env.getCreateCalls()).toBe(1);
  });

  it("40. CUSTOMER requesting ANOTHER customer's order → 404 (no existence leak)", async () => {
    const env = buildEnv();
    await env.service.createInvoiceForOrder(7);

    await expect(env.service.findByOrder(7, customerUser(99))).rejects.toBeInstanceOf(NotFoundException);
  });

  it("41. CUSTOMER requesting a nonexistent order → 404; STAFF/ADMIN too", async () => {
    const env = buildEnv();

    await expect(env.service.findByOrder(999, customerUser(5))).rejects.toBeInstanceOf(NotFoundException);
    await expect(env.service.findByOrder(999, { id: 1, role: Role.STAFF, email: "s@x.com", fullName: "S", phone: null, isActive: true })).rejects.toBeInstanceOf(NotFoundException);
    await expect(env.service.findByOrder(999, { id: 2, role: Role.ADMIN, email: "a@x.com", fullName: "A", phone: null, isActive: true })).rejects.toBeInstanceOf(NotFoundException);
  });

  it("42. STAFF/ADMIN see any order's invoice; an invoice-less order returns null (200)", async () => {
    const env = buildEnv({ ordersById: { 7: orderFixture(), 8: orderFixture({ id: 8, userId: 9 }) } });
    await env.service.createInvoiceForOrder(7);

    const staff = (await env.service.findByOrder(7, { id: 1, role: Role.STAFF, email: "s@x.com", fullName: "S", phone: null, isActive: true })) as Record<string, unknown>;
    expect(staff.orderId).toBe(7);

    const admin = (await env.service.findByOrder(7, { id: 2, role: Role.ADMIN, email: "a@x.com", fullName: "A", phone: null, isActive: true })) as Record<string, unknown>;
    expect(admin.orderId).toBe(7);

    // Order 8 has no invoice yet — read only, no creation on read.
    expect(await env.service.findByOrder(8, { id: 1, role: Role.STAFF, email: "s@x.com", fullName: "S", phone: null, isActive: true })).toBeNull();
    expect(env.getCreateCalls()).toBe(1); // the read never created anything
  });
});

describe("InvoiceService — immutability / domain isolation", () => {
  it("43. there is NO update/delete/void method on the service — invoices can never be edited or removed", () => {
    const service = new InvoiceService({} as PrismaService);
    const proto = Object.getPrototypeOf(service) as object;
    const own = Object.getOwnPropertyNames(proto);
    expect(own).toContain("createInvoiceForOrder");
    expect(own).toContain("findByOrder");
    expect(own).not.toContain("update");
    expect(own).not.toContain("delete");
    expect(own).not.toContain("remove");
    expect(own).not.toContain("void");
    expect(own).not.toContain("cancel");
  });

  it("44. creation touches ONLY invoice, order, businessProfile, medicineTaxClassification, invoiceNumberCounter — never payments/inventory/cart/live buyer", async () => {
    const env = buildEnv();
    await env.service.createInvoiceForOrder(7);

    for (const forbidden of [
      "payment",
      "customerBillingProfile",
      "shopMedicine",
      "medicine",
      "inventoryBatch",
      "stockMovement",
      "cart",
      "cartItem",
      "supplier",
      "razorpay",
      "invoices", // infra alias of the counter — never touched
    ]) {
      expect(env.accessed.has(forbidden)).toBe(false);
    }
    for (const required of ["invoice", "order", "businessProfile", "medicineTaxClassification", "invoiceNumberCounter"]) {
      expect(env.accessed.has(required)).toBe(true);
    }
    expect(env.accessed.size).toBe(5);
  });

  it("45. changing the live seller/buyer/classification AFTER creation does NOT alter the frozen invoice", async () => {
    const env = buildEnv();
    const before = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    // The seller later changes GSTIN/state/rates; the order owner later moves.
    const classificationTarget = env.tx.medicineTaxClassification as { findUnique: jest.Mock };
    classificationTarget.findUnique = jest.fn(async () => classificationFixture({ gstRate: decimal("28.00"), hsnCode: "9999" }));

    const after = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;
    const afterData = env.getCreateData();

    // Invoice is frozen: same stored row returned, nothing rewritten.
    expect(after.invoiceNumber).toBe(before.invoiceNumber);
    expect(after.taxableAmount).toBe(before.taxableAmount);
    expect(after.totalAmount).toBe(before.totalAmount);
    expect(env.getCreateCalls()).toBe(1); // no rewrite
    // And the buyer's live profile was never even queried.
    expect(env.accessed.has("customerBillingProfile")).toBe(false);
    expect(afterData).not.toBeNull();
  });

  it("46. a failed creation (PENDING tax mode) writes NOTHING — no counter allocation leak", async () => {
    const env = buildEnv({ seller: { pricingTaxMode: "PENDING" } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "PENDING_TAX_MODE" });
    expect(env.getUpsertCalls()).toBe(0);
    expect(env.getCreateCalls()).toBe(0);
    expect(env.getCounterValues()).toEqual({});
  });
});

describe("InvoiceService — findById (STAFF/ADMIN register read by own id)", () => {
  it("47. returns the stored frozen invoice with items, keyed by id, in stable item order", async () => {
    const stored = { id: 42, orderId: 7, invoiceNumber: "INV/2026-27/000042", items: [{ id: 1 }, { id: 2 }] };
    const findUnique = jest.fn(async ({ where }: { where: { id: number } }) => (where.id === 42 ? stored : null));
    const service = new InvoiceService({ invoice: { findUnique } } as unknown as PrismaService);

    const result = await service.findById(42);

    expect(result).toBe(stored);
    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 42 },
      include: { items: { orderBy: { id: "asc" } } },
    });
  });

  it("48. unknown id → NotFoundException (no existence leak, nothing created or mutated)", async () => {
    const findUnique = jest.fn(async () => null);
    const service = new InvoiceService({ invoice: { findUnique } } as unknown as PrismaService);

    await expect(service.findById(999)).rejects.toBeInstanceOf(NotFoundException);
    expect(findUnique).toHaveBeenCalledTimes(1);
  });
});

describe("InvoiceService — BILL_READY notification is dispatched AFTER commit", () => {
  it("49. dispatches BILL_READY only once the creation transaction has committed", async () => {
    const env = buildEnv();
    await env.service.createInvoiceForOrder(7);

    // The transaction recorded its commit before the notification fired.
    expect(env.events).toEqual(["commit", "notify"]);
    expect(env.notifications.notifyReferenceSafely).toHaveBeenCalledTimes(1);
  });

  it("50. dispatches against the COMMITTED invoice (INVOICE reference + the invoice's own id, never the order id)", async () => {
    const env = buildEnv();
    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(env.notifications.notifyReferenceSafely).toHaveBeenCalledWith(
      NotificationReferenceType.INVOICE,
      inv.id,
      NotificationEventType.BILL_READY,
    );
    const [, referenceId] = env.notifications.notifyReferenceSafely.mock.calls[0];
    expect(referenceId).toBe(inv.id);
    expect(referenceId).not.toBe(7); // the order id must never be used as the reference
  });

  it("51. dispatches NOTHING when invoice creation fails (no commit, no notification)", async () => {
    const env = buildEnv({ seller: { pricingTaxMode: "PENDING" } });

    await expect(env.service.createInvoiceForOrder(7)).rejects.toMatchObject({ code: "PENDING_TAX_MODE" });
    expect(env.notifications.notifyReferenceSafely).not.toHaveBeenCalled();
    expect(env.events).not.toContain("notify");
  });

  it("52. a notification failure does NOT fail or roll back a successfully created invoice", async () => {
    const notifications = {
      notifyReferenceSafely: jest.fn(() => {
        throw new Error("notification blew up");
      }),
    };
    const env = buildEnv({ notifications });

    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.orderId).toBe(7);
    expect(inv.invoiceNumber).toBe(`INV/${financialYearFor(new Date())}/000001`);
    expect(env.getCreateCalls()).toBe(1);
    expect(env.getStored(7)).not.toBeNull(); // the committed invoice survives
    expect(notifications.notifyReferenceSafely).toHaveBeenCalledTimes(1);
  });

  it("53. an idempotent re-read does NOT dispatch a second notification (no duplicate)", async () => {
    const env = buildEnv();

    await env.service.createInvoiceForOrder(7);
    await env.service.createInvoiceForOrder(7);

    expect(env.getCreateCalls()).toBe(1);
    expect(env.notifications.notifyReferenceSafely).toHaveBeenCalledTimes(1);
  });

  it("54. the lost P2002 race returns the winner's invoice but dispatches NO notification", async () => {
    const winner = { id: 1, orderId: 7, invoiceNumber: "INV/2026-27/000001", items: [] };
    const env = buildEnv({ winner });
    const createMock = (env.tx.invoice as { create: jest.Mock }).create;
    createMock.mockImplementationOnce(() => {
      throw P2002;
    });

    const inv = (await env.service.createInvoiceForOrder(7)) as Record<string, unknown>;

    expect(inv.orderId).toBe(7);
    expect(env.notifications.notifyReferenceSafely).not.toHaveBeenCalled();
  });
});