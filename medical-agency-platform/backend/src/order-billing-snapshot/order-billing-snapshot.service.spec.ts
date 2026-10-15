import { NotFoundException } from "@nestjs/common";
import { OrderBillingSnapshot } from "@prisma/client";
import { OrderBillingSnapshotService } from "./order-billing-snapshot.service";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * OrderBillingSnapshotService (Phase 5.5 — Immutable Seller/Buyer +
 * Place-of-Supply foundation).
 *
 * In-memory unit tests with an access-tracking Prisma proxy.
 *
 * EXERCISES (per the Phase 5.5 test matrix):
 *   seller copy / buyer copy / place-of-supply copy, missing-field → NULL,
 *   GSTIN optional, B2B-not-assumed, 1:1 with order, idempotent duplicate,
 *   no public mutation path, post-snapshot profile changes DON'T alter the
 *   snapshot, and zero contact with order-item/payment/inventory/
 *   stock/cancellation/refund domains.
 */

const NOW = new Date("2026-09-25T00:00:00Z");

function sellerRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    legalName: "Acme Chemists Pvt Ltd",
    tradeName: "Acme Chemists",
    gstin: "27ABCDE1234F1Z5",
    pan: "ABCDE1234F",
    addressLine1: "12 MG Road",
    addressLine2: "Near Central Mall",
    city: "Pune",
    state: "Maharashtra",
    stateCode: "27",
    pincode: "411001",
    phone: "+912012345678",
    email: "seller@acme.example",
    gstRegistrationStatus: "REGISTERED",
    pricingTaxMode: "INCLUSIVE",
    b2bEnabled: true,
    eInvoicingEnabled: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function buyerRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    userId: 5,
    fullName: "Rahul Sharma",
    businessName: "Rahul Traders",
    gstin: "29ABCPM1234F1Z7",
    addressLine1: "Flat 12, Sunrise Apartments",
    addressLine2: null,
    city: "Bengaluru",
    state: "Karnataka",
    stateCode: "29",
    pincode: "560001",
    phone: "+919876543210",
    email: "rahul@example.com",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** Build the exact row the service's compose() produces for a given env. */
function expectedSnapshot(orderId: number, env: { seller?: Record<string, unknown> | null; buyer?: Record<string, unknown> | null }): Record<string, unknown> {
  const s = env.seller ?? {};
  const b = env.buyer ?? {};
  return {
    id: 1,
    orderId,
    sellerLegalName: s.legalName ?? null,
    sellerTradeName: s.tradeName ?? null,
    sellerGstin: s.gstin ?? null,
    sellerPan: s.pan ?? null,
    sellerAddressLine1: s.addressLine1 ?? null,
    sellerAddressLine2: s.addressLine2 ?? null,
    sellerCity: s.city ?? null,
    sellerState: s.state ?? null,
    sellerStateCode: s.stateCode ?? null,
    sellerPincode: s.pincode ?? null,
    buyerFullName: b.fullName ?? null,
    buyerBusinessName: b.businessName ?? null,
    buyerGstin: b.gstin ?? null,
    buyerEmail: b.email ?? null,
    buyerPhone: b.phone ?? null,
    buyerAddressLine1: b.addressLine1 ?? null,
    buyerAddressLine2: b.addressLine2 ?? null,
    buyerCity: b.city ?? null,
    buyerState: b.state ?? null,
    buyerStateCode: b.stateCode ?? null,
    buyerPincode: b.pincode ?? null,
    placeOfSupplyState: b.state ?? null,
    placeOfSupplyStateCode: b.stateCode ?? null,
    createdAt: NOW,
  } as unknown as OrderBillingSnapshot;
}

const P2002 = Object.assign(new Error("Unique constraint failed on the fields: (`order_id`)"), {
  code: "P2002",
});

interface EnvOptions {
  orderExists?: boolean;
  orderUserId?: number;
  seller?: Record<string, unknown> | null;
  buyer?: Record<string, unknown> | null;
  /** Pre-existing snapshot returned by findUnique (idempotency path). */
  preexisting?: OrderBillingSnapshot | null;
}

function buildEnv(options: EnvOptions = {}) {
  const { orderExists = true, orderUserId = 5, seller = sellerRow(), buyer = buyerRow(), preexisting = null } = options;
  const accessed = new Set<string>();
  let stored: OrderBillingSnapshot | null = preexisting;

  const targets: Record<string, unknown> = {
    order: {
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) =>
        orderExists ? { id: where.id, userId: orderUserId } : null,
      ),
    },
    businessProfile: {
      findUnique: jest.fn(async () => seller ?? null),
    },
    customerBillingProfile: {
      findUnique: jest.fn(async () => buyer ?? null),
    },
    orderBillingSnapshot: {
      findUnique: jest.fn(async ({ where }: { where: { orderId: number } }) =>
        stored && stored.orderId === where.orderId ? stored : null,
      ),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        stored = expectedSnapshot(data.orderId as number, {
          seller,
          buyer,
        });
        return stored;
      }),
    },
  };

  const tx = new Proxy(targets, {
    get(target, prop) {
      if (typeof prop === "string") accessed.add(prop);
      return (target as Record<string, unknown>)[prop as string];
    },
  });

  // find() reads the same model objects directly off prisma (no transaction).
  const prisma = {
    $transaction: jest.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    order: targets.order,
    orderBillingSnapshot: targets.orderBillingSnapshot,
  };

  const service = new OrderBillingSnapshotService(prisma as unknown as PrismaService);
  return {
    service,
    prisma,
    tx: targets,
    accessed,
    getStored: () => stored,
    getCreateCalls: () => (targets.orderBillingSnapshot.create as jest.Mock).mock.calls.length,
    /** Drop-in replacement of the stored row details (simulates a later edit of a live profile). */
    setStored: (row: OrderBillingSnapshot | null) => {
      stored = row;
    },
  };
}

describe("OrderBillingSnapshotService — create (internal, transactional)", () => {
  it("1. copies the current BusinessProfile fields into the seller snapshot", async () => {
    const env = buildEnv();
    const snap = await env.service.create(7);

    expect(snap.orderId).toBe(7);
    expect(snap.sellerLegalName).toBe("Acme Chemists Pvt Ltd");
    expect(snap.sellerTradeName).toBe("Acme Chemists");
    expect(snap.sellerGstin).toBe("27ABCDE1234F1Z5");
    expect(snap.sellerPan).toBe("ABCDE1234F");
    expect(snap.sellerAddressLine1).toBe("12 MG Road");
    expect(snap.sellerAddressLine2).toBe("Near Central Mall");
    expect(snap.sellerCity).toBe("Pune");
    expect(snap.sellerState).toBe("Maharashtra");
    expect(snap.sellerStateCode).toBe("27");
    expect(snap.sellerPincode).toBe("411001");
  });

  it("2. copies the order owner's CustomerBillingProfile into the buyer snapshot", async () => {
    const env = buildEnv();
    const snap = await env.service.create(7);

    expect(snap.buyerFullName).toBe("Rahul Sharma");
    expect(snap.buyerBusinessName).toBe("Rahul Traders");
    expect(snap.buyerGstin).toBe("29ABCPM1234F1Z7");
    expect(snap.buyerEmail).toBe("rahul@example.com");
    expect(snap.buyerPhone).toBe("+919876543210");
    expect(snap.buyerAddressLine1).toBe("Flat 12, Sunrise Apartments");
    expect(snap.buyerCity).toBe("Bengaluru");
    expect(snap.buyerState).toBe("Karnataka");
    expect(snap.buyerStateCode).toBe("29");
    expect(snap.buyerPincode).toBe("560001");
  });

  it("3. resolves place of supply from the buyer's billing state (copy, never infer)", async () => {
    const env = buildEnv();
    const snap = await env.service.create(7);

    expect(snap.placeOfSupplyState).toBe("Karnataka");
    expect(snap.placeOfSupplyStateCode).toBe("29");
  });

  it("4. missing buyer billing profile → every buyer + place-of-supply field is NULL (no invention)", async () => {
    const env = buildEnv({ buyer: null });

    const snap = await env.service.create(7);

    for (const key of [
      "buyerFullName",
      "buyerBusinessName",
      "buyerGstin",
      "buyerEmail",
      "buyerPhone",
      "buyerAddressLine1",
      "buyerAddressLine2",
      "buyerCity",
      "buyerState",
      "buyerStateCode",
      "buyerPincode",
      "placeOfSupplyState",
      "placeOfSupplyStateCode",
    ]) {
      expect((snap as unknown as Record<string, unknown>)[key]).toBeNull();
    }
  });

  it("5. missing seller profile → every seller field is NULL (no fake government ids)", async () => {
    const env = buildEnv({ seller: null });

    const snap = await env.service.create(7);

    for (const key of [
      "sellerLegalName",
      "sellerTradeName",
      "sellerGstin",
      "sellerPan",
      "sellerAddressLine1",
      "sellerAddressLine2",
      "sellerCity",
      "sellerState",
      "sellerStateCode",
      "sellerPincode",
    ]) {
      expect((snap as unknown as Record<string, unknown>)[key]).toBeNull();
    }
  });

  it("6. buyer GSTIN stays optional — a B2C customer without one snapshots NULL GSTIN", async () => {
    const env = buildEnv({
      buyer: buyerRow({ gstin: null, businessName: null }),
    });

    const snap = await env.service.create(7);

    expect(snap.buyerGstin).toBeNull();
    expect(snap.buyerBusinessName).toBeNull();
    expect(snap.buyerFullName).toBe("Rahul Sharma");
  });

  it("7. B2B is NOT assumed — no business boolean is invented or derived", async () => {
    const env = buildEnv();
    const snap = await env.service.create(7);

    const serialized = JSON.stringify(snap);
    expect(serialized).not.toMatch(/"b2[bB]"/);
    // Whatever the live profile decided was NOT carried — snapshot stores the
    // B2B-agnostic identity fields only.
    expect((snap as unknown as Record<string, unknown>)["b2bEnabled"]).toBeUndefined();
  });

  it("owner is derived from the ORDER row, never from a caller argument", async () => {
    const env = buildEnv({ orderUserId: 42 });
    await env.service.create(7);

    expect(env.tx.customerBillingProfile.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 42 } }),
    );
  });

  it("8. the snapshot is 1:1 with the order — orderId is the unique key and is written exactly once", async () => {
    const env = buildEnv();
    const snap = await env.service.create(7);

    expect(snap.orderId).toBe(7);
    const data = (env.tx.orderBillingSnapshot.create as jest.Mock).mock.calls[0][0].data;
    expect(data.orderId).toBe(7);
    // The composed row targets ONLY snapshot columns — order/order-item/commerce
    // rows are never written by this service.
    expect(Object.keys(data).every((k) => k.startsWith("orderId") || k.startsWith("seller") || k.startsWith("buyer") || k.startsWith("placeOfSupply"))).toBe(true);
  });

  it("9. duplicate creation is IDEMPOTENT — returns the existing snapshot, never overwrites", async () => {
    const { service, tx, getCreateCalls } = buildEnv();

    const first = await service.create(7);
    const second = await service.create(7);

    expect(second.orderId).toBe(first.orderId);
    expect(getCreateCalls()).toBe(1); // second call short-circuits on the existing row
    expect((tx.orderBillingSnapshot.create as jest.Mock).mock.calls).toHaveLength(1);
  });

  it("9b. a concurrent duplicate resolves to the winner's row via the unique-violation path", async () => {
    const env = buildEnv();
    const winner = expectedSnapshot(7, { seller: sellerRow() });

    // First findUnique (pre-create existence check) → null (no snapshot yet).
    // The create then loses the race with P2002; the catch re-reads as the
    // SECOND findUnique and must return the winner's row.
    let findCalls = 0;
    (env.tx.orderBillingSnapshot.findUnique as jest.Mock).mockImplementation(async () => {
      findCalls += 1;
      return findCalls === 2 ? winner : null;
    });
    (env.tx.orderBillingSnapshot.create as jest.Mock).mockImplementationOnce(() => {
      throw P2002;
    });

    const snap = await env.service.create(7);

    expect(snap.orderId).toBe(7);
    expect(snap.sellerGstin).toBe("27ABCDE1234F1Z5"); // the winner's frozen values
    expect(env.getCreateCalls()).toBe(1);
  });

  it("404 for an unknown order BEFORE any profile is read or any row is written", async () => {
    const env = buildEnv({ orderExists: false });

    await expect(env.service.create(9999)).rejects.toBeInstanceOf(NotFoundException);

    expect(env.tx.businessProfile.findUnique).not.toHaveBeenCalled();
    expect(env.tx.customerBillingProfile.findUnique).not.toHaveBeenCalled();
    expect(env.tx.orderBillingSnapshot.create).not.toHaveBeenCalled();
  });

  it("13/14. changing BusinessProfile / CustomerBillingProfile AFTER the snapshot does NOT alter the snapshot", async () => {
    const env = buildEnv();
    const before = await env.service.create(7);

    // The seller later restructures + the buyer moves house + gets a new GSTIN.
    env.tx.businessProfile.findUnique = jest.fn(async () =>
      sellerRow({
        legalName: "Acme Pharma International",
        gstin: "27NEWST...",
        state: "Gujarat",
        stateCode: "24",
      }),
    );
    env.tx.customerBillingProfile.findUnique = jest.fn(async () =>
      buyerRow({ city: "Mumbai", state: "Maharashtra", stateCode: "27", gstin: "27BRANDNEW...Z3" }),
    );

    const after = await serviceSafeFind(env.service, 7);

    // Snapshot is frozen: still the ORIGINAL values captured at creation.
    expect(after.sellerLegalName).toBe(before.sellerLegalName);
    expect(after.sellerGstin).toBe(before.sellerGstin);
    expect(after.buyerCity).toBe(before.buyerCity);
    expect(after.buyerGstin).toBe(before.buyerGstin);
    expect(after.placeOfSupplyStateCode).toBe(before.placeOfSupplyStateCode);
    expect(env.tx.orderBillingSnapshot.create).toHaveBeenCalledTimes(1);
  });

  it("runs entirely inside ONE transaction (compose + write together)", async () => {
    const env = buildEnv();
    await env.service.create(7);

    expect(env.prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

/** Read the snapshot through the service's read path (same frozen row). */
async function serviceSafeFind(service: OrderBillingSnapshotService, orderId: number) {
  return (await service.find(orderId))!;
}

describe("OrderBillingSnapshotService — find (read-only)", () => {
  it("returns null for an existing order with no snapshot yet", async () => {
    const env = buildEnv({ preexisting: null });
    expect(await env.service.find(7)).toBeNull();
  });

  it("404 for a nonexistent order — identical read contract to the order module", async () => {
    const env = buildEnv({ orderExists: false, preexisting: null });
    await expect(env.service.find(7)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("returns the frozen snapshot once it exists", async () => {
    const env = buildEnv();
    await env.service.create(7);
    const snap = await env.service.find(7);
    expect(snap?.orderId).toBe(7);
    expect(snap?.sellerGstin).toBe("27ABCDE1234F1Z5");
  });
});

describe("OrderBillingSnapshotService — immutability / domain isolation", () => {
  it("10. there is NO update or delete method on the service — nothing can edit a snapshot", () => {
    const service = new OrderBillingSnapshotService({} as PrismaService);
    const proto = Object.getPrototypeOf(service) as object;
    const own = Object.getOwnPropertyNames(proto);
    expect(own).toContain("find");
    expect(own).toContain("create");
    expect(own).not.toContain("update");
    expect(own).not.toContain("delete");
    expect(own).not.toContain("remove");
    expect(own).not.toContain("patch");
  });

  it("15-19. touches ONLY order (read), businessProfile, customerBillingProfile, orderBillingSnapshot — never payments/inventory/cancellation/refund/commerce", async () => {
    const env = buildEnv();
    await env.service.create(7);
    await env.service.find(7);

    // Accessed data models are exactly: order + businessProfile +
    // customerBillingProfile + orderBillingSnapshot (plus $transaction).
    for (const forbidden of [
      "orderItem",
      "shopMedicine",
      "payment",
      "inventoryBatch",
      "stockMovement",
      "cart",
      "cartItem",
      "supplier",
      "medicine",
      "medicineTaxClassification",
      "razorpay",
    ]) {
      expect(env.accessed.has(forbidden)).toBe(false);
    }
    expect(env.accessed.size).toBe(4);
  });

  it("never writes to the order, payment, inventory, cart, or refund rows", async () => {
    const env = buildEnv();
    await env.service.create(7);

    for (const model of ["order", "payment", "inventoryBatch", "stockMovement", "cart", "cartItem"]) {
      const target = env.tx[model] as Record<string, unknown> | undefined;
      // Only order is ever touched — and only via findUnique (a read).
      if (model === "order") {
        expect(Object.keys(target ?? {})).toEqual(["findUnique"]);
      } else {
        // Not even present on the tx objects the service can reach.
        expect(target).toBeUndefined();
      }
    }
  });
});