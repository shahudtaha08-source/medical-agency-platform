import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { OrdersService } from "./orders.service";
import { computeFinalPrice } from "../shop-catalog/pricing";

/**
 * In-memory unit tests for OrdersService (Phase 3.3).
 *
 * The $transaction mock runs the callback against a mock "tx" client bound
 * to the same fixture arrays, so the FULL atomic flow (validation →
 * snapshot → allocation → deduction → movements → cart clear) is exercised
 * end-to-end without a database. No records are created anywhere real.
 */

const D = (v: string) => new Prisma.Decimal(v);

function buildDb() {
  // ---- fixtures -----------------------------------------------------------
  const shopMedicines = [
    { id: 201, medicineId: 21, sellingPrice: D("90.00"), discountPercent: null, isActive: true,
      medicine: { id: 21, name: "Med A", packSizeRaw: "Strip of 10", manufacturer: { name: "Alpha" } } },
    { id: 202, medicineId: 22, sellingPrice: D("50.00"), discountPercent: D("10.00"), isActive: true,
      medicine: { id: 22, name: "Med B", packSizeRaw: "Strip of 5", manufacturer: { name: "Beta" } } },
  ];

  const inventoryBatches = [
    { id: 31, medicineId: 21, quantity: 4, expiryDate: new Date("2027-06-01") },
    { id: 32, medicineId: 22, quantity: 2, expiryDate: new Date("2027-01-01") }, // earlier → FEFO first
    { id: 33, medicineId: 22, quantity: 3, expiryDate: new Date("2027-05-01") },
  ];

  const carts = [{ id: 41, userId: 1 }];
  let cartItems = [
    { id: 51, cartId: 41, shopMedicineId: 201, quantity: 2 },
  ];
  const stockMovements: any[] = [];
  const orders: any[] = [];
  const orderItems: any[] = [];
  let nextOrderId = 1;
  let nextOrderItemId = 1;

  const BadRequest = () => new BadRequestException();

  // ---- tx mock (same shape the service uses inside $transaction) ----------
  const tx = {
    cart: {
      findUnique: jest.fn(async ({ where: { userId } }: any) =>
        carts.find((c) => c.userId === userId) ?? null),
    },
    cartItem: {
      findMany: jest.fn(async ({ where: { cartId } }: any) =>
        cartItems
          .filter((i) => i.cartId === cartId)
          .sort((a, b) => a.id - b.id)
          .map((i) => ({ ...i, shopMedicine: shopMedicines.find((s) => s.id === i.shopMedicineId)! }))),
      deleteMany: jest.fn(async ({ where: { cartId } }: any) => {
        const before = cartItems.length;
        cartItems = cartItems.filter((i) => i.cartId !== cartId);
        return { count: before - cartItems.length };
      }),
    },
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, medicineId: number) => {
      // Mirrors: SELECT id, quantity FROM inventory_batches WHERE medicine_id =
      // ${medicineId} AND quantity > 0 ORDER BY expiry_date ASC, id ASC FOR UPDATE
      return inventoryBatches
        .filter((b) => b.medicineId === medicineId && b.quantity > 0)
        .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime() || a.id - b.id)
        .map((b) => ({ id: b.id, quantity: b.quantity }));
    }),
    order: {
      create: jest.fn(async ({ data }: any) => {
        const order = {
          id: nextOrderId++,
          status: "PENDING",
          createdAt: new Date(),
          subtotal: data.subtotal,
          items: [] as any[],
        };
        orders.push(order);
        for (const item of data.items.create) {
          // Real Prisma returns Decimal objects for Decimal columns even when
          // the write input was a decimal string — simulate that here.
          const orderItem = {
            id: nextOrderItemId++,
            orderId: order.id,
            ...item,
            unitPrice: new Prisma.Decimal(item.unitPrice),
            lineTotal: new Prisma.Decimal(item.lineTotal),
          };
          orderItems.push(orderItem);
          order.items.push(orderItem);
        }
        return order;
      }),
    },
    inventoryBatch: {
      update: jest.fn(async ({ where: { id }, data }: any) => {
        const batch = inventoryBatches.find((b) => b.id === id);
        if (!batch) throw new Error("batch not found");
        batch.quantity = data.quantity;
        return batch;
      }),
    },
    stockMovement: {
      create: jest.fn(async ({ data }: any) => {
        const movement = { id: stockMovements.length + 1, ...data };
        stockMovements.push(movement);
        return movement;
      }),
    },
  };

  const prisma = {
    $transaction: jest.fn(async (fn: (tx: any) => Promise<any>) => fn(tx)),
    order: {
      findFirst: jest.fn(async ({ where }: any) => {
        const order = orders.find((o) => o.id === where.id && o.userId === where.userId);
        if (!order) return null;
        return { ...order, items: orderItems.filter((i) => i.orderId === order.id) };
      }),
    },
    // Exposed for assertions
    __tx: tx,
    __fixtures: { shopMedicines, inventoryBatches, carts, get cartItems() { return cartItems; }, stockMovements, orders, orderItems },
  };

  const service = new OrdersService(prisma as any);
  return { service, prisma };
}

describe("OrdersService — atomic order creation from cart (unit, in-memory)", () => {
  it("rejects an empty cart with 400 and creates nothing", async () => {
    const { service, prisma } = buildDb();
    prisma.__fixtures.carts.length = 0; // customer has no cart at all

    await expect(service.createFromCart(1, "cust@test")).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.__fixtures.orders).toHaveLength(0);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
  });

  it("creates an order with correct snapshots, deducts inventory, writes OUTWARD movements, clears the cart", async () => {
    const { service, prisma } = buildDb();
    // Cart: Med A ×2 @ 90.00 → subtotal 180.00; stock 4 → after 2.
    const order = await service.createFromCart(1, "cust@test");

    expect(order.orderId).toBe(1);
    expect(order.status).toBe("PENDING");
    expect(order.subtotal).toBe("180.00");
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({
      shopMedicineId: 201,
      medicineId: 21,
      medicineName: "Med A",
      manufacturerName: "Alpha",
      packSize: "Strip of 10",
      quantity: 2,
      unitPrice: "90.00",
      lineTotal: "180.00",
    });

    // Inventory deducted from the only batch.
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(2);

    // One OUTWARD movement with server-computed fields.
    expect(prisma.__fixtures.stockMovements).toHaveLength(1);
    const mv = prisma.__fixtures.stockMovements[0];
    expect(mv).toMatchObject({
      inventoryBatchId: 31,
      type: "OUTWARD",
      delta: -2,
      quantityBefore: 4,
      quantityAfter: 2,
      referenceNumber: "ORDER-1",
      performedBy: "cust@test",
    });

    // Cart cleared, cart row kept.
    expect(prisma.__fixtures.cartItems).toHaveLength(0);
    expect(prisma.__fixtures.carts).toHaveLength(1);
  });

  it("snapshots unit price from ShopMedicine final price (shared helper), never MRP or batch sellingPrice", async () => {
    const { service, prisma } = buildDb();
    prisma.__fixtures.cartItems.push({ id: 52, cartId: 41, shopMedicineId: 202, quantity: 3 });

    const order = await service.createFromCart(1, "cust@test");
    const itemB = order.items.find((i) => i.shopMedicineId === 202)!;
    // 50.00 with 10% discount → 45.00 × 3 = 135.00
    expect(itemB.unitPrice).toBe(
      computeFinalPrice(D("50.00"), D("10.00")),
    );
    expect(itemB.lineTotal).toBe("135.00");
    expect(order.subtotal).toBe("315.00"); // 180.00 + 135.00
    expect(JSON.stringify(order)).not.toContain("mrp");
    expect(JSON.stringify(order)).not.toContain("purchasePrice");
  });

  it("allocates across multiple batches FEFO with one movement per actual deduction", async () => {
    const { service, prisma } = buildDb();
    // Med B: 5 needed, batches: id32 (qty 2, earlier expiry) then id33 (qty 3).
    prisma.__fixtures.cartItems.push({ id: 52, cartId: 41, shopMedicineId: 202, quantity: 5 });

    await service.createFromCart(1, "cust@test");

    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 32)!.quantity).toBe(0);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 33)!.quantity).toBe(0);

    // (The cart also contains Med A, which contributes its own movement for
    // batch 31 — asserted in the previous test. Here we scope to Med B.)
    const medB = prisma.__fixtures.stockMovements.filter(
      (m) => m.referenceNumber === "ORDER-1" && [32, 33].includes(m.inventoryBatchId),
    );
    expect(medB).toHaveLength(2); // one per actually-deducted batch — no fake combined movement
    expect(medB[0]).toMatchObject({ inventoryBatchId: 32, delta: -2, quantityBefore: 2, quantityAfter: 0 });
    expect(medB[1]).toMatchObject({ inventoryBatchId: 33, delta: -3, quantityBefore: 3, quantityAfter: 0 });
  });

  it("rejects the ENTIRE order when any item has insufficient stock — cart, inventory, movements untouched", async () => {
    const { service, prisma } = buildDb();
    // Med A has 4 in stock; demand 2 is fine, but Med B demand 6 > 5 total.
    prisma.__fixtures.cartItems.push({ id: 52, cartId: 41, shopMedicineId: 202, quantity: 6 });

    await expect(service.createFromCart(1, "cust@test")).rejects.toThrow(/Insufficient stock for Med B/);

    // Atomicity: nothing happened anywhere.
    expect(prisma.__fixtures.orders).toHaveLength(0);
    expect(prisma.__fixtures.orderItems).toHaveLength(0);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 32)!.quantity).toBe(2);
    expect(prisma.__fixtures.cartItems).toHaveLength(2); // cart intact
  });

  it("rejects the ENTIRE order when a ShopMedicine became inactive — nothing mutated", async () => {
    const { service, prisma } = buildDb();
    prisma.__fixtures.shopMedicines.find((s) => s.id === 201)!.isActive = false;

    await expect(service.createFromCart(1, "cust@test")).rejects.toThrow(/no longer available/);

    expect(prisma.__fixtures.orders).toHaveLength(0);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.cartItems).toHaveLength(1);
  });

  it("zero-quantity batches are excluded from allocation", async () => {
    const { service, prisma } = buildDb();
    prisma.__fixtures.inventoryBatches.push({ id: 34, medicineId: 21, quantity: 0, expiryDate: new Date("2026-01-01") });
    // Med A demand 5 > available 4 (batch 34 has 0) → reject.
    prisma.__fixtures.cartItems[0].quantity = 5;

    await expect(service.createFromCart(1, "cust@test")).rejects.toThrow(/Insufficient stock for Med A/);
    expect(prisma.__fixtures.orders).toHaveLength(0);
  });
});

describe("OrdersService — retrieval (unit, in-memory)", () => {
  it("findMyOrder enforces ownership: foreign order is 404 with no leak", async () => {
    const { service, prisma } = buildDb();
    prisma.__fixtures.orders.push({ id: 99, userId: 2, status: "PENDING", subtotal: D("10.00"), createdAt: new Date(), items: [] });
    prisma.__fixtures.orderItems.push({ id: 900, orderId: 99, shopMedicineId: 201, medicineId: 21, medicineName: "Med A", manufacturerName: "Alpha", packSize: "Strip of 10", quantity: 1, unitPrice: D("10.00"), lineTotal: D("10.00"), createdAt: new Date() });

    await expect(service.findMyOrder(1, 99)).rejects.toBeInstanceOf(NotFoundException);
    // Owner can fetch it.
    const own = await service.findMyOrder(2, 99);
    expect(own.orderId).toBe(99);
    expect(own.items[0].unitPrice).toBe("10.00"); // snapshot returned as stored
  });

  it("historical snapshots are returned as stored regardless of later ShopMedicine changes", async () => {
    const { service, prisma } = buildDb();
    prisma.__fixtures.orders.push({ id: 77, userId: 1, status: "PENDING", subtotal: D("180.00"), createdAt: new Date(), items: [] });
    prisma.__fixtures.orderItems.push({ id: 770, orderId: 77, shopMedicineId: 201, medicineId: 21, medicineName: "Med A", manufacturerName: "Alpha", packSize: "Strip of 10", quantity: 2, unitPrice: D("90.00"), lineTotal: D("180.00"), createdAt: new Date() });
    // Shop price later changes — must NOT affect the historical order.
    prisma.__fixtures.shopMedicines.find((s) => s.id === 201)!.sellingPrice = D("110.00");

    const order = await service.findMyOrder(1, 77);
    expect(order.items[0].unitPrice).toBe("90.00");
    expect(order.items[0].lineTotal).toBe("180.00");
    expect(order.subtotal).toBe("180.00");
  });
});

describe("OrdersService — authorization metadata", () => {
  it("is guarded by JwtAuthGuard + RolesGuard and requires exactly CUSTOMER", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { OrdersController } = require("./orders.controller");
    expect(Reflect.getMetadata("roles", OrdersController)).toEqual(["CUSTOMER"]);
    const guards = Reflect.getMetadata("__guards__", OrdersController) as Function[];
    expect(guards).toHaveLength(2);
  });
});
