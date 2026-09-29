import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { OrderStatus, PaymentStatus, Prisma, Role } from "@prisma/client";
import { validate } from "class-validator";
import { OrdersService } from "./orders.service";
import { StockAllocationService } from "../inventory/stock-allocation.service";
import { OrderBillingSnapshotService } from "../order-billing-snapshot/order-billing-snapshot.service";
import { computeFinalPrice } from "../shop-catalog/pricing";
import { isAllowedTransition, isCancellable } from "./order-status-workflow";
import { UpdateOrderStatusDto } from "./dto/update-order-status.dto";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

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
  // Users with deliberately present password hashes so the tests can prove
  // those secrets never reach a staff/admin order response.
  const users = [
    { id: 1, email: "cust1@test", role: "CUSTOMER", fullName: "Customer One", phone: "111", passwordHash: "hash-1" },
    { id: 2, email: "cust2@test", role: "CUSTOMER", fullName: "Customer Two", phone: "222", passwordHash: "hash-2" },
    { id: 3, email: "staff@test", role: "STAFF", fullName: "Staff User", phone: "333", passwordHash: "hash-3" },
    { id: 4, email: "admin@test", role: "ADMIN", fullName: "Admin User", phone: "444", passwordHash: "hash-4" },
  ];
  const stockMovements: any[] = [];
  const payments: any[] = [];
  const orders: any[] = [];
  const orderItems: any[] = [];
  const orderBillingSnapshots: any[] = [];
  let nextOrderId = 1;
  let nextOrderItemId = 1;

  // Phase 5.5/5.11 fixture profiles the real OrderBillingSnapshotService reads
  // through the SAME mock tx as order creation (it is genuinely composed inside
  // the order's $transaction — the unit test proves the wiring).
  const sellerProfile = {
    legalName: "Shree Mayur Medical",
    tradeName: null as string | null,
    gstin: null as string | null,
    pan: null as string | null,
    addressLine1: null as string | null,
    addressLine2: null as string | null,
    city: null as string | null,
    state: null as string | null,
    stateCode: null as string | null,
    pincode: null as string | null,
  };
  const buyerProfile = {
    fullName: "Customer One",
    businessName: null as string | null,
    gstin: null as string | null,
    email: "cust1@test",
    phone: "111",
    addressLine1: null as string | null,
    addressLine2: null as string | null,
    city: null as string | null,
    state: null as string | null,
    stateCode: null as string | null,
    pincode: null as string | null,
  };

  // Real Prisma resolves the order.user relation for the staff include AND
  // projects it through the `select` the service passes — so passwordHash
  // never leaves the database. The mock reproduces both: it joins the user
  // and applies the same safe projection here.
  const toSafeCustomer = (u: any) =>
    u ? { id: u.id, email: u.email, fullName: u.fullName, phone: u.phone } : null;
  const withRelations = (order: any) => ({
    ...order,
    items: orderItems.filter((i) => i.orderId === order.id),
    user: toSafeCustomer(users.find((u) => u.id === order.userId) ?? null),
  });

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
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...params: any[]) => {
      const sql = strings.join("?");
      // Lock the order row: SELECT ... FROM orders WHERE id = ${id} FOR UPDATE
      if (sql.includes("FROM orders")) {
        const order = orders.find((o) => o.id === params[0]);
        return order ? [{ id: order.id, status: order.status }] : [];
      }
      // Lock one named batch: inventory_batches WHERE id = ${id} FOR UPDATE
      if (!sql.includes("WHERE medicine_id")) {
        const batch = inventoryBatches.find((b) => b.id === params[0]);
        return batch
          ? [
              {
                id: batch.id,
                medicine_id: batch.medicineId,
                batch_number: (batch as any).batchNumber ?? null,
                expiry_date: batch.expiryDate,
                quantity: batch.quantity,
              },
            ]
          : [];
      }
      // FEFO allocation: ... WHERE medicine_id = ${id} AND quantity > 0
      // ORDER BY expiry_date ASC, id ASC FOR UPDATE — returned in raw DB
      // (snake_case) shape, exactly like the real driver.
      return inventoryBatches
        .filter((b) => b.medicineId === params[0] && b.quantity > 0)
        .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime() || a.id - b.id)
        .map((b) => ({
          id: b.id,
          medicine_id: b.medicineId,
          batch_number: (b as any).batchNumber ?? null,
          expiry_date: b.expiryDate,
          quantity: b.quantity,
        }));
    }),
    order: {
      create: jest.fn(async ({ data }: any) => {
        const order = {
          id: nextOrderId++,
          userId: data.userId,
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
      // Read the row the snapshot service needs (id + owner) inside the SAME tx.
      findUnique: jest.fn(async ({ where: { id } }: any) => {
        const order = orders.find((o) => o.id === id);
        return order ? { id: order.id, userId: order.userId } : null;
      }),
    // Conditional status write INSIDE the transaction (cancellation) — mirrors
    // the main prisma.order.updateMany mock.
    updateMany: jest.fn(async ({ where, data }: any) => {
      const order = orders.find((o) => o.id === where.id);
      if (!order || order.status !== where.status) return { count: 0 };
      order.status = data.status;
      return { count: 1 };
    }),
    },
    // Phase 5.11 — the billing snapshot service is composed INSIDE the same tx.
    orderBillingSnapshot: {
      findUnique: jest.fn(async ({ where }: any) =>
        orderBillingSnapshots.find((s) => s.orderId === where.orderId) ?? null),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: orderBillingSnapshots.length + 1, ...data };
        orderBillingSnapshots.push(row);
        return row;
      }),
    },
    businessProfile: {
      findUnique: jest.fn(async () => ({ ...sellerProfile })),
    },
    customerBillingProfile: {
      findUnique: jest.fn(async ({ where: { userId } }: any) =>
        userId === 1 ? { ...buyerProfile } : null),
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
      findMany: jest.fn(async ({ where, orderBy }: any) => {
        const scoped = stockMovements.filter(
          (m) =>
            (!where?.referenceNumber || m.referenceNumber === where.referenceNumber) &&
            (!where?.type || m.type === where.type),
        );
        if (orderBy?.id === "asc") scoped.sort((a, b) => a.id - b.id);
        return scoped;
      }),
    },
    payment: {
      updateMany: jest.fn(async ({ where, data }: any) => {
        const selected = payments.filter(
          (p) =>
            p.orderId === where.orderId &&
            where.status?.in?.includes(p.status),
        );
        for (const p of selected) p.status = data.status;
        return { count: selected.length };
      }),
    },
  };

  const prisma = {
    // Runs the callback against the tx mock AND models PostgreSQL rollback:
    // if the callback throws, every in-memory fixture is reverted to the
    // pre-transaction state. This makes atomicity tests honest — a mid-
    // transaction failure leaves NO partial mutations behind.
    $transaction: jest.fn(async (fn: (tx: any) => Promise<any>) => {
      const snapshot = {
        inventoryBatches: inventoryBatches.map((b) => ({ ...b })),
        cartItems: [...cartItems],
        stockMovements: [...stockMovements],
        orderItems: [...orderItems],
        orders: orders.map((o) => ({ ...o, items: [...o.items] })),
        orderBillingSnapshots: [...orderBillingSnapshots],
      };
      try {
        return await fn(tx);
      } catch (err) {
        inventoryBatches.splice(0, inventoryBatches.length, ...snapshot.inventoryBatches);
        cartItems.splice(0, cartItems.length, ...snapshot.cartItems);
        stockMovements.splice(0, stockMovements.length, ...snapshot.stockMovements);
        orderItems.splice(0, orderItems.length, ...snapshot.orderItems);
        orders.splice(0, orders.length, ...snapshot.orders);
        orderBillingSnapshots.splice(0, orderBillingSnapshots.length, ...snapshot.orderBillingSnapshots);
        throw err;
      }
    }),
    order: {
      // Customer path — ownership-enforced (id AND userId must match).
      findFirst: jest.fn(async ({ where }: any) => {
        const order = orders.find((o) => o.id === where.id && o.userId === where.userId);
        return order ? withRelations(order) : null;
      }),
      // Staff/admin path — any order by id.
      findUnique: jest.fn(async ({ where: { id } }: any) => {
        const order = orders.find((o) => o.id === id);
        return order ? withRelations(order) : null;
      }),
      // Role-aware list — scoped to a userId when one is in the where clause.
      findMany: jest.fn(async ({ where, skip = 0, take }: any) => {
        const scoped = (where?.userId ? orders.filter((o) => o.userId === where.userId) : [...orders])
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return scoped.slice(skip, skip + take).map(withRelations);
      }),
      count: jest.fn(async ({ where }: any) =>
        where?.userId ? orders.filter((o) => o.userId === where.userId).length : orders.length),
      // Conditional status write (WHERE id AND status = current) — mirrors the
      // atomic single-statement update the service relies on for the workflow.
      updateMany: jest.fn(async ({ where, data }: any) => {
        const order = orders.find((o) => o.id === where.id);
        if (!order || order.status !== where.status) return { count: 0 };
        order.status = data.status;
        return { count: 1 };
      }),
    },
    // Exposed for assertions
    __tx: tx,
    __fixtures: {
      shopMedicines,
      inventoryBatches,
      carts,
      users,
      get cartItems() { return cartItems; },
      stockMovements,
      payments,
      orders,
      orderItems,
      orderBillingSnapshots,
    },
  };

  const service = new OrdersService(
    prisma as any,
    new OrderBillingSnapshotService(prisma as any),
    new StockAllocationService(prisma as any),
  );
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

    // Phase 5.11: the immutable billing snapshot was composed INSIDE the SAME
    // transaction, copying the CURRENT seller/buyer profiles (nulls stay null).
    expect(prisma.__fixtures.orderBillingSnapshots).toHaveLength(1);
    expect(prisma.__fixtures.orderBillingSnapshots[0]).toMatchObject({
      orderId: 1,
      sellerLegalName: "Shree Mayur Medical",
      buyerFullName: "Customer One",
      buyerEmail: "cust1@test",
      placeOfSupplyState: null,
    });
  });

  it("rolls back the ENTIRE order when the billing snapshot cannot be frozen", async () => {
    const { service, prisma } = buildDb();
    // The snapshot service reads the seller profile through the SAME tx; make
    // that read fail so the snapshot cannot be composed. The whole order
    // placement must roll back — order, items, inventory, movements, snapshot.
    prisma.__tx.businessProfile.findUnique.mockRejectedValueOnce(new Error("db down"));

    await expect(service.createFromCart(1, "cust@test")).rejects.toThrow(/db down/);

    expect(prisma.__fixtures.orders).toHaveLength(0);
    expect(prisma.__fixtures.orderItems).toHaveLength(0);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
    expect(prisma.__fixtures.orderBillingSnapshots).toHaveLength(0);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.cartItems).toHaveLength(1);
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

describe("OrdersService — role-aware retrieval (unit, in-memory)", () => {
  // Authenticated users as produced by JwtStrategy (role served from the DB).
  const cust1: AuthenticatedUser = { id: 1, email: "cust1@test", role: Role.CUSTOMER, fullName: "Customer One", phone: "111", isActive: true };
  const cust2: AuthenticatedUser = { id: 2, email: "cust2@test", role: Role.CUSTOMER, fullName: "Customer Two", phone: "222", isActive: true };
  const staff: AuthenticatedUser = { id: 3, email: "staff@test", role: Role.STAFF, fullName: "Staff User", phone: "333", isActive: true };
  const admin: AuthenticatedUser = { id: 4, email: "admin@test", role: Role.ADMIN, fullName: "Admin User", phone: "444", isActive: true };

  /** Two orders across two customers: #11 → cust1, #12 → cust2. */
  function buildRetrievalDb() {
    const db = buildDb();
    db.prisma.__fixtures.orders.push(
      { id: 11, userId: 1, status: "PENDING", subtotal: D("180.00"), createdAt: new Date("2026-09-01T10:00:00Z"), items: [] },
      { id: 12, userId: 2, status: "CONFIRMED", subtotal: D("45.00"), createdAt: new Date("2026-09-02T10:00:00Z"), items: [] },
    );
    db.prisma.__fixtures.orderItems.push(
      { id: 111, orderId: 11, shopMedicineId: 201, medicineId: 21, medicineName: "Med A", manufacturerName: "Alpha", packSize: "Strip of 10", quantity: 2, unitPrice: D("90.00"), lineTotal: D("180.00"), createdAt: new Date() },
      { id: 121, orderId: 12, shopMedicineId: 202, medicineId: 22, medicineName: "Med B", manufacturerName: "Beta", packSize: "Strip of 5", quantity: 1, unitPrice: D("45.00"), lineTotal: D("45.00"), createdAt: new Date() },
    );
    return db;
  }

  describe("CUSTOMER", () => {
    it("can list ONLY their own orders, with the unchanged response shape", async () => {
      const { service } = buildRetrievalDb();
      const res = await service.findOrders(cust1, {});

      expect(res.data).toHaveLength(1);
      expect(res.data[0].orderId).toBe(11);
      // Customer identity is a staff/admin-only addition — never on customer views.
      expect(res.data[0]).not.toHaveProperty("customer");
      expect(res.meta).toEqual({ page: 1, pageSize: 10, total: 1, totalPages: 1 });
      expect(res.data[0].items[0]).toMatchObject({
        medicineName: "Med A",
        manufacturerName: "Alpha",
        packSize: "Strip of 10",
        quantity: 2,
        unitPrice: "90.00",
        lineTotal: "180.00",
      });
    });

    it("keeps pagination behavior intact", async () => {
      const { service } = buildRetrievalDb();
      const res = await service.findOrders(cust1, { page: 1, pageSize: 1 });
      expect(res.data).toHaveLength(1);
      expect(res.meta).toEqual({ page: 1, pageSize: 1, total: 1, totalPages: 1 });
    });

    it("CAN retrieve their own order", async () => {
      const { service } = buildRetrievalDb();
      const order = await service.findOrder(cust1, 11);
      expect(order.orderId).toBe(11);
      expect(order.items[0].unitPrice).toBe("90.00");
    });

    it("CANNOT retrieve another customer's order — 404 with no existence leak", async () => {
      const { service } = buildRetrievalDb();
      await expect(service.findOrder(cust1, 12)).rejects.toBeInstanceOf(NotFoundException);
    });

    it("historical snapshots are returned as stored regardless of later ShopMedicine changes", async () => {
      const { service, prisma } = buildRetrievalDb();
      // Shop price later changes — must NOT affect the historical order.
      prisma.__fixtures.shopMedicines.find((s) => s.id === 201)!.sellingPrice = D("110.00");

      const order = await service.findOrder(cust1, 11);
      expect(order.items[0].unitPrice).toBe("90.00");
      expect(order.items[0].lineTotal).toBe("180.00");
      expect(order.subtotal).toBe("180.00");
    });
  });

  describe("STAFF", () => {
    it("can list ALL orders, newest first, with a safe customer identity on each", async () => {
      const { service } = buildRetrievalDb();
      const res = await service.findOrders(staff, {});

      expect(res.data.map((o) => o.orderId)).toEqual([12, 11]);
      expect(res.meta.total).toBe(2);
      expect(res.data[0].customer).toEqual({ id: 2, email: "cust2@test", fullName: "Customer Two", phone: "222" });
      expect(res.data[1].customer).toEqual({ id: 1, email: "cust1@test", fullName: "Customer One", phone: "111" });
    });

    it("can retrieve ANOTHER customer's order with customer identity + item snapshots", async () => {
      const { service } = buildRetrievalDb();
      const order = await service.findOrder(staff, 11);

      expect(order.orderId).toBe(11);
      expect(order.customer).toEqual({ id: 1, email: "cust1@test", fullName: "Customer One", phone: "111" });
      expect(order.items[0]).toMatchObject({
        orderItemId: 111,
        medicineName: "Med A",
        manufacturerName: "Alpha",
        packSize: "Strip of 10",
        quantity: 2,
        unitPrice: "90.00",
        lineTotal: "180.00",
      });
    });

    it("requests ONLY safe customer fields in the Prisma select (never passwordHash)", async () => {
      const { service, prisma } = buildRetrievalDb();

      await service.findOrders(staff, {});
      const listSelect = (prisma.order.findMany.mock.calls[0][0] as any).include.user.select;
      expect(listSelect).toEqual({ id: true, email: true, fullName: true, phone: true });
      expect(listSelect).not.toHaveProperty("passwordHash");
      expect(listSelect).not.toHaveProperty("role");

      await service.findOrder(staff, 11);
      const detailSelect = (prisma.order.findUnique.mock.calls[0][0] as any).include.user.select;
      expect(detailSelect).toEqual({ id: true, email: true, fullName: true, phone: true });
      expect(detailSelect).not.toHaveProperty("passwordHash");
    });

    it("response never exposes password hashes or auth secrets", async () => {
      const { service } = buildRetrievalDb();
      const list = await service.findOrders(staff, {});
      const detail = await service.findOrder(staff, 11);

      expect(JSON.stringify(list)).not.toContain("passwordHash");
      expect(JSON.stringify(list)).not.toContain("hash-1");
      expect(JSON.stringify(list)).not.toContain("hash-2");
      expect(JSON.stringify(detail)).not.toContain("passwordHash");
      expect(JSON.stringify(detail)).not.toContain("hash-1");
    });

    it("detail keeps historical snapshots regardless of later ShopMedicine changes", async () => {
      const { service, prisma } = buildRetrievalDb();
      prisma.__fixtures.shopMedicines.find((s) => s.id === 201)!.sellingPrice = D("110.00");

      const order = await service.findOrder(staff, 11);
      expect(order.items[0].unitPrice).toBe("90.00");
      expect(order.items[0].lineTotal).toBe("180.00");
      expect(order.subtotal).toBe("180.00");
    });
  });

  describe("ADMIN", () => {
    it("can list ALL orders", async () => {
      const { service } = buildRetrievalDb();
      const res = await service.findOrders(admin, {});
      expect(res.data.map((o) => o.orderId)).toEqual([12, 11]);
      expect(res.data[1].customer.email).toBe("cust1@test");
    });

    it("can retrieve ANOTHER customer's order", async () => {
      const { service } = buildRetrievalDb();
      const order = await service.findOrder(admin, 12);
      expect(order.orderId).toBe(12);
      expect(order.customer.email).toBe("cust2@test");
    });
  });

  it("an empty system (zero orders) still returns a valid paginated envelope", async () => {
    const { service } = buildDb(); // no orders pushed
    const res = await service.findOrders(staff, {});
    expect(res.data).toEqual([]);
    expect(res.meta).toEqual({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  });
});

describe("OrdersService — authorization metadata", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { OrdersController } = require("./orders.controller");

  it("every route is guarded by JwtAuthGuard + RolesGuard (unauthenticated stays 401/)", () => {
    const guards = Reflect.getMetadata("__guards__", OrdersController) as Function[];
    expect(guards).toHaveLength(2);
  });

  it("POST create remains CUSTOMER-only — STAFF/ADMIN are blocked by RolesGuard", () => {
    // The controller enforces the matrix; RolesGuard (roles.guard.spec.ts)
    // turns a non-matching role into 403 and a missing user into a guard 401.
    expect(Reflect.getMetadata("roles", OrdersController.prototype.create)).toEqual(["CUSTOMER"]);
  });

  it("GET list is open to CUSTOMER, STAFF, and ADMIN", () => {
    expect(Reflect.getMetadata("roles", OrdersController.prototype.findOrders)).toEqual(["CUSTOMER", "STAFF", "ADMIN"]);
  });

  it("GET detail is open to CUSTOMER, STAFF, and ADMIN", () => {
    expect(Reflect.getMetadata("roles", OrdersController.prototype.findOrder)).toEqual(["CUSTOMER", "STAFF", "ADMIN"]);
  });

  it("PATCH status is STAFF/ADMIN-only — CUSTOMER is rejected by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", OrdersController.prototype.updateOrderStatus) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
    expect(roles).not.toContain("CUSTOMER");
  });

  it("PATCH cancel is STAFF/ADMIN-only — CUSTOMER is rejected by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", OrdersController.prototype.cancelOrder) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
    expect(roles).not.toContain("CUSTOMER");
  });
});

describe("order-status-workflow — central transition matrix", () => {
  it("allows exactly the documented forward edges", () => {
    const allowed: Array<[OrderStatus, OrderStatus]> = [
      [OrderStatus.PENDING, OrderStatus.CONFIRMED],
      [OrderStatus.PENDING, OrderStatus.CANCELLED],
      [OrderStatus.CONFIRMED, OrderStatus.PROCESSING],
      [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
      [OrderStatus.PROCESSING, OrderStatus.READY],
      [OrderStatus.PROCESSING, OrderStatus.CANCELLED],
      [OrderStatus.READY, OrderStatus.COMPLETED],
      [OrderStatus.READY, OrderStatus.CANCELLED],
    ];
    for (const [from, to] of allowed) {
      expect(isAllowedTransition(from, to)).toBe(true);
    }
  });

  it("rejects arbitrary jumps, backward moves, no-ops, and terminal-state edges", () => {
    const forbidden: Array<[OrderStatus, OrderStatus]> = [
      [OrderStatus.PENDING, OrderStatus.PENDING],
      [OrderStatus.PENDING, OrderStatus.PROCESSING],
      [OrderStatus.PENDING, OrderStatus.READY],
      [OrderStatus.PENDING, OrderStatus.COMPLETED],
      [OrderStatus.CONFIRMED, OrderStatus.CONFIRMED],
      [OrderStatus.CONFIRMED, OrderStatus.READY],
      [OrderStatus.CONFIRMED, OrderStatus.COMPLETED],
      [OrderStatus.PROCESSING, OrderStatus.PROCESSING],
      [OrderStatus.READY, OrderStatus.PROCESSING],
      [OrderStatus.READY, OrderStatus.READY],
      [OrderStatus.READY, OrderStatus.PENDING],
      [OrderStatus.COMPLETED, OrderStatus.COMPLETED],
      [OrderStatus.COMPLETED, OrderStatus.PENDING],
      [OrderStatus.COMPLETED, OrderStatus.CONFIRMED],
      [OrderStatus.COMPLETED, OrderStatus.CANCELLED],
      [OrderStatus.CANCELLED, OrderStatus.CANCELLED],
      [OrderStatus.CANCELLED, OrderStatus.CONFIRMED],
      [OrderStatus.CANCELLED, OrderStatus.PENDING],
    ];
    for (const [from, to] of forbidden) {
      expect(isAllowedTransition(from, to)).toBe(false);
    }
  });

  it("isCancellable matches the matrix: active states yes, terminal states no", () => {
    expect(isCancellable(OrderStatus.PENDING)).toBe(true);
    expect(isCancellable(OrderStatus.CONFIRMED)).toBe(true);
    expect(isCancellable(OrderStatus.PROCESSING)).toBe(true);
    expect(isCancellable(OrderStatus.READY)).toBe(true);
    expect(isCancellable(OrderStatus.COMPLETED)).toBe(false);
    expect(isCancellable(OrderStatus.CANCELLED)).toBe(false);
  });
});

describe("OrdersService — status workflow (unit, in-memory)", () => {
  function buildStatusDb(status: OrderStatus = OrderStatus.PENDING) {
    const db = buildDb();
    db.prisma.__fixtures.orders.push(
      { id: 11, userId: 1, status, subtotal: D("180.00"), createdAt: new Date("2026-09-01T10:00:00Z"), items: [] },
    );
    db.prisma.__fixtures.orderItems.push(
      { id: 111, orderId: 11, shopMedicineId: 201, medicineId: 21, medicineName: "Med A", manufacturerName: "Alpha", packSize: "Strip of 10", quantity: 2, unitPrice: D("90.00"), lineTotal: D("180.00"), createdAt: new Date() },
    );
    return db;
  }

  it("STAFF/ADMIN can change PENDING → CONFIRMED (service used by both roles)", async () => {
    const { service } = buildStatusDb(OrderStatus.PENDING);
    const updated = await service.updateStatus(11, OrderStatus.CONFIRMED);

    expect(updated.orderId).toBe(11);
    expect(updated.status).toBe(OrderStatus.CONFIRMED);
    expect(updated.customer).toEqual({ id: 1, email: "cust1@test", fullName: "Customer One", phone: "111" });
  });

  it("PENDING → CANCELLED via the status endpoint is rejected (409) — order, inventory, movements untouched", async () => {
    const { service, prisma } = buildStatusDb(OrderStatus.PENDING);
    await expect(service.updateStatus(11, OrderStatus.CANCELLED)).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.__fixtures.orders.find((o) => o.id === 11)!.status).toBe(OrderStatus.PENDING);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
  });

  it("CONFIRMED → PROCESSING works", async () => {
    const { service } = buildStatusDb(OrderStatus.CONFIRMED);
    const updated = await service.updateStatus(11, OrderStatus.PROCESSING);
    expect(updated.status).toBe(OrderStatus.PROCESSING);
  });

  it("CONFIRMED → CANCELLED via the status endpoint is rejected (409) — order, inventory, movements untouched", async () => {
    const { service, prisma } = buildStatusDb(OrderStatus.CONFIRMED);
    await expect(service.updateStatus(11, OrderStatus.CANCELLED)).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.__fixtures.orders.find((o) => o.id === 11)!.status).toBe(OrderStatus.CONFIRMED);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
  });

  it("PROCESSING → READY works", async () => {
    const { service } = buildStatusDb(OrderStatus.PROCESSING);
    const updated = await service.updateStatus(11, OrderStatus.READY);
    expect(updated.status).toBe(OrderStatus.READY);
  });

  it("PROCESSING → CANCELLED via the status endpoint is rejected (409) — order, inventory, movements untouched", async () => {
    const { service, prisma } = buildStatusDb(OrderStatus.PROCESSING);
    await expect(service.updateStatus(11, OrderStatus.CANCELLED)).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.__fixtures.orders.find((o) => o.id === 11)!.status).toBe(OrderStatus.PROCESSING);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
  });

  it("READY → COMPLETED works", async () => {
    const { service } = buildStatusDb(OrderStatus.READY);
    const updated = await service.updateStatus(11, OrderStatus.COMPLETED);
    expect(updated.status).toBe(OrderStatus.COMPLETED);
  });

  it("COMPLETED is a fulfilment transition — a PENDING MANUAL payment is neither gated nor mutated", async () => {
    // F3 regression: order fulfilment and the payment lifecycle are decoupled
    // by design. COMPLETED means the fulfilment pipeline reached its terminal
    // state; it does NOT consult the payment row, and it never flips the
    // payment (contrast with cancellation, which actively CANCELLs a
    // PENDING/PROCESSING intent). Only the status column of the orders table
    // is written.
    const { service, prisma } = buildStatusDb(OrderStatus.READY);
    const payment = {
      id: 99, orderId: 11, amount: D("180.00"), currency: "INR",
      status: PaymentStatus.PENDING, provider: "MANUAL",
      providerPaymentId: null, providerOrderId: null,
      createdAt: new Date("2026-09-01T10:00:00Z"),
      updatedAt: new Date("2026-09-01T10:00:00Z"),
    };
    prisma.__fixtures.payments.push(payment);

    const updated = await service.updateStatus(11, OrderStatus.COMPLETED);

    expect(updated.status).toBe(OrderStatus.COMPLETED);
    // The payment row is completely untouched — bit-for-bit identical.
    expect(prisma.__fixtures.payments.find((p) => p.orderId === 11)).toEqual(payment);
    // No payment write occurred during the transition.
    expect(prisma.__tx.payment.updateMany).not.toHaveBeenCalled();
  });

  it("READY → CANCELLED via the status endpoint is rejected (409) — order, inventory, movements untouched", async () => {
    const { service, prisma } = buildStatusDb(OrderStatus.READY);
    await expect(service.updateStatus(11, OrderStatus.CANCELLED)).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.__fixtures.orders.find((o) => o.id === 11)!.status).toBe(OrderStatus.READY);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
  });

  it("the CANCELLED rejection message points the caller to the dedicated cancellation endpoint", async () => {
    const { service } = buildStatusDb(OrderStatus.PENDING);
    await expect(service.updateStatus(11, OrderStatus.CANCELLED)).rejects.toMatchObject({
      message: expect.stringMatching(/\/api\/orders\/:id\/cancel/),
    });
  });

  it("a COMPLETED order cannot change (409) — every target is rejected, CANCELLED included", async () => {
    const { service } = buildStatusDb(OrderStatus.COMPLETED);
    await expect(service.updateStatus(11, OrderStatus.CANCELLED)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.updateStatus(11, OrderStatus.READY)).rejects.toBeInstanceOf(ConflictException);
  });

  it("a CANCELLED order cannot change (409, matrix has no edges)", async () => {
    const { service } = buildStatusDb(OrderStatus.CANCELLED);
    await expect(service.updateStatus(11, OrderStatus.CONFIRMED)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.updateStatus(11, OrderStatus.PENDING)).rejects.toBeInstanceOf(ConflictException);
  });

  it("an invalid transition is rejected with 409 (PENDING → PROCESSING/COMPLETED)", async () => {
    const { service } = buildStatusDb(OrderStatus.PENDING);
    await expect(service.updateStatus(11, OrderStatus.PROCESSING)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.updateStatus(11, OrderStatus.COMPLETED)).rejects.toBeInstanceOf(ConflictException);
  });

  it("a missing order returns 404", async () => {
    const { service } = buildStatusDb(OrderStatus.PENDING);
    await expect(service.updateStatus(999, OrderStatus.CONFIRMED)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("writes ONLY the status column, guarded by WHERE id AND status = current", async () => {
    const { service, prisma } = buildStatusDb(OrderStatus.PENDING);

    await service.updateStatus(11, OrderStatus.CONFIRMED);

    const call = (prisma.order.updateMany as jest.Mock).mock.calls[0][0];
    expect(call.where).toEqual({ id: 11, status: OrderStatus.PENDING });
    expect(call.data).toEqual({ status: OrderStatus.CONFIRMED });
  });

  it("subtotal and item snapshots remain unchanged after a transition", async () => {
    const { service, prisma } = buildStatusDb(OrderStatus.PENDING);

    const updated = await service.updateStatus(11, OrderStatus.CONFIRMED);

    expect(updated.subtotal).toBe("180.00");
    expect(updated.items[0]).toMatchObject({
      orderItemId: 111,
      medicineName: "Med A",
      unitPrice: "90.00",
      lineTotal: "180.00",
    });
    expect(prisma.__fixtures.orders.find((o) => o.id === 11)!.subtotal.toFixed(2)).toBe("180.00");
    expect(prisma.__fixtures.orderItems.find((i) => i.orderId === 11)!.lineTotal.toFixed(2)).toBe("180.00");
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.stockMovements).toHaveLength(0);
    expect(prisma.__fixtures.cartItems).toHaveLength(1);
  });

  it("fails safely (409) when the conditional write matches zero rows (concurrent update)", async () => {
    const { service, prisma } = buildStatusDb(OrderStatus.PENDING);
    (prisma.order.updateMany as jest.Mock).mockResolvedValueOnce({ count: 0 });

    await expect(service.updateStatus(11, OrderStatus.CONFIRMED)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.__fixtures.orders.find((o) => o.id === 11)!.status).toBe(OrderStatus.PENDING);
  });
});

describe("UpdateOrderStatusDto — request validation", () => {
  it("accepts a valid enum status", async () => {
    const dto = Object.assign(new UpdateOrderStatusDto(), { status: OrderStatus.CONFIRMED });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it("rejects a status that is not in the OrderStatus enum", async () => {
    const dto = Object.assign(new UpdateOrderStatusDto(), { status: "SHIPPED" });
    const errors = await validate(dto);
    expect(errors).toHaveLength(1);
  });
});

describe("OrdersService — cancellation with exact inventory restoration (unit, in-memory)", () => {
  const cust1: AuthenticatedUser = { id: 1, email: "cust1@test", role: Role.CUSTOMER, fullName: "Customer One", phone: "111", isActive: true };
  const staff: AuthenticatedUser = { id: 3, email: "staff@test", role: Role.STAFF, fullName: "Staff User", phone: "333", isActive: true };
  const admin: AuthenticatedUser = { id: 4, email: "admin@test", role: Role.ADMIN, fullName: "Admin User", phone: "444", isActive: true };

  /**
   * Places a REAL order through createFromCart (with optional extra cart
   * items) so the append-only OUTWARD trail is authentic — cancellation then
   * reads that trail back as the source of truth for exact restoration.
   */
  async function buildOrderedDb(
    extraCartItems: Array<{ id: number; cartId: number; shopMedicineId: number; quantity: number }> = [],
  ) {
    const db = buildDb();
    for (const item of extraCartItems) {
      db.prisma.__fixtures.cartItems.push(item);
    }
    await db.service.createFromCart(1, "cust@test");
    return db;
  }

  it("cancels a PENDING order, restoring the exact quantity to the ORIGINAL batch with one INWARD movement", async () => {
    const { service, prisma } = await buildOrderedDb();
    // Order 1: Med A x2 @90 → batch 31 (4 → 2), OUTWARD ORDER-1 delta -2.

    const cancelled = await service.cancelOrder(staff, 1);

    expect(cancelled.status).toBe(OrderStatus.CANCELLED);
    expect(cancelled.subtotal).toBe("180.00");
    expect(cancelled.customer).toEqual({ id: 1, email: "cust1@test", fullName: "Customer One", phone: "111" });

    // Exact batch restored to its pre-order quantity.
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);

    // Original OUTWARD untouched; one INWARD restoration follows it.
    expect(prisma.__fixtures.stockMovements).toHaveLength(2);
    expect(prisma.__fixtures.stockMovements[0]).toMatchObject({
      inventoryBatchId: 31,
      type: "OUTWARD",
      delta: -2,
      quantityBefore: 4,
      quantityAfter: 2,
      referenceNumber: "ORDER-1",
    });
    expect(prisma.__fixtures.stockMovements[1]).toMatchObject({
      inventoryBatchId: 31,
      type: "INWARD",
      delta: 2,
      quantityBefore: 2,
      quantityAfter: 4,
      notes: "Cancelled order #1",
      referenceNumber: "ORDER-1-CANCEL",
      performedBy: "staff@test",
    });
  });

  it("ADMIN can cancel, recording performedBy = the acting admin email", async () => {
    const { service, prisma } = await buildOrderedDb();
    await service.cancelOrder(admin, 1);
    const restore = prisma.__fixtures.stockMovements.find((m) => m.referenceNumber === "ORDER-1-CANCEL")!;
    expect(restore.performedBy).toBe("admin@test");
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
  });

  it("restores EVERY exact batch for a FEFO multi-batch order (Med B spans batches 32 + 33)", async () => {
    const { service, prisma } = await buildOrderedDb([
      { id: 52, cartId: 41, shopMedicineId: 202, quantity: 5 },
    ]);
    // Order 1: Med A x2 (batch 31: 4→2) + Med B x5 (batch 32: 2→0, batch 33: 3→0).

    await service.cancelOrder(staff, 1);

    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 32)!.quantity).toBe(2);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 33)!.quantity).toBe(3);

    const restores = prisma.__fixtures.stockMovements.filter((m) => m.referenceNumber === "ORDER-1-CANCEL");
    expect(restores).toHaveLength(3); // one per actually-restored batch
    expect(
      restores.map((r) => [r.inventoryBatchId, r.type, r.delta, r.quantityBefore, r.quantityAfter]),
    ).toEqual([
      [31, "INWARD", 2, 2, 4],
      [32, "INWARD", 2, 0, 2],
      [33, "INWARD", 3, 0, 3],
    ]);
  });

  it("leaves subtotal and every OrderItem snapshot untouched", async () => {
    const { service, prisma } = await buildOrderedDb([
      { id: 52, cartId: 41, shopMedicineId: 202, quantity: 5 },
    ]);
    const cancelled = await service.cancelOrder(staff, 1);

    expect(cancelled.subtotal).toBe("405.00");
    expect(cancelled.items[0]).toMatchObject({
      medicineName: "Med A",
      quantity: 2,
      unitPrice: "90.00",
      lineTotal: "180.00",
    });
    expect(cancelled.items[1]).toMatchObject({
      medicineName: "Med B",
      quantity: 5,
      unitPrice: "45.00",
      lineTotal: "225.00",
    });
    expect(prisma.__fixtures.orderItems.find((i) => i.orderId === 1 && i.medicineId === 22)!.lineTotal.toFixed(2)).toBe("225.00");
  });

  it("does NOT mutate or duplicate the original OUTWARD movement (append-only), and writes no refund/payment artifacts", async () => {
    const { service, prisma } = await buildOrderedDb();
    const cancelled = await service.cancelOrder(staff, 1);

    const outward = prisma.__fixtures.stockMovements.filter(
      (m) => m.type === "OUTWARD" && m.referenceNumber === "ORDER-1",
    );
    expect(outward).toHaveLength(1);
    expect(outward[0]).toMatchObject({ inventoryBatchId: 31, delta: -2, quantityBefore: 4, quantityAfter: 2 });

    const restores = prisma.__fixtures.stockMovements.filter((m) => m.referenceNumber === "ORDER-1-CANCEL");
    expect(restores).toHaveLength(1);
    expect(restores[0].type).toBe("INWARD"); // never a refund/payment type

    expect(JSON.stringify(cancelled)).not.toContain("refund");
    expect(JSON.stringify(cancelled)).not.toContain("payment");
  });

  it("restores ONLY quantities the order actually deducted — spurious movements sharing the reference are ignored", async () => {
    const { service, prisma } = await buildOrderedDb();
    // A manual/unrelated INWARD tagged "ORDER-1" must never be unwound.
    prisma.__fixtures.stockMovements.push({
      id: 99,
      inventoryBatchId: 33,
      type: "INWARD",
      delta: 5,
      quantityBefore: 3,
      quantityAfter: 8,
      referenceNumber: "ORDER-1",
      notes: "manual stock-in",
      performedBy: "admin@test",
    });

    await service.cancelOrder(staff, 1);

    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 33)!.quantity).toBe(3); // untouched
    const restores = prisma.__fixtures.stockMovements.filter(
      (m) => m.referenceNumber === "ORDER-1-CANCEL",
    );
    expect(restores).toHaveLength(1);
    expect(restores[0].inventoryBatchId).toBe(31);
  });

  it("can cancel from CONFIRMED, PROCESSING, and READY (walked through the workflow)", async () => {
    const cases: Array<[OrderStatus, OrderStatus[]]> = [
      [OrderStatus.CONFIRMED, [OrderStatus.CONFIRMED]],
      [OrderStatus.PROCESSING, [OrderStatus.CONFIRMED, OrderStatus.PROCESSING]],
      [OrderStatus.READY, [OrderStatus.CONFIRMED, OrderStatus.PROCESSING, OrderStatus.READY]],
    ];
    for (const [target, path] of cases) {
      const db = await buildOrderedDb();
      for (const status of path) {
        await db.service.updateStatus(1, status);
      }
      const cancelled = await db.service.cancelOrder(staff, 1);
      expect(cancelled.status).toBe(OrderStatus.CANCELLED);
      expect(db.prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
      expect(target).toBe(path[path.length - 1]);
    }
  });

  it("a missing order returns 404 and mutates nothing", async () => {
    const { service, prisma } = await buildOrderedDb();
    await expect(service.cancelOrder(staff, 999)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.__fixtures.orders.find((o) => o.id === 1)!.status).toBe(OrderStatus.PENDING);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(2);
    expect(prisma.__fixtures.stockMovements).toHaveLength(1);
  });

  it("a rejected status→CANCELLED attempt leaves the order cancellable — dedicated endpoint still restores exactly", async () => {
    const { service, prisma } = await buildOrderedDb();
    // Batch 31: 4 → 2, OUTWARD ORDER-1 exists; nothing restored yet.
    await expect(service.updateStatus(1, OrderStatus.CANCELLED)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.__fixtures.orders.find((o) => o.id === 1)!.status).toBe(OrderStatus.PENDING);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(2);
    expect(prisma.__fixtures.stockMovements).toHaveLength(1); // no INWARD ever created

    const cancelled = await service.cancelOrder(staff, 1);
    expect(cancelled.status).toBe(OrderStatus.CANCELLED);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(
      prisma.__fixtures.stockMovements.filter((m) => m.referenceNumber === "ORDER-1-CANCEL"),
    ).toHaveLength(1);
  });

  it("a COMPLETED order cannot be cancelled (409) and nothing is restored", async () => {
    const db = await buildOrderedDb();
    await db.service.updateStatus(1, OrderStatus.CONFIRMED);
    await db.service.updateStatus(1, OrderStatus.PROCESSING);
    await db.service.updateStatus(1, OrderStatus.READY);
    await db.service.updateStatus(1, OrderStatus.COMPLETED);

    await expect(db.service.cancelOrder(staff, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(db.prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(2);
    expect(db.prisma.__fixtures.stockMovements).toHaveLength(1);
  });

  it("an already-CANCELLED order refuses cancellation (409) — stock can never be restored twice", async () => {
    const db = await buildOrderedDb();
    // Simulate an order cancelled before the hardened path existed (Phase
    // 3.6A contract: status flipped via the status endpoint, inventory never
    // restored). The dedicated cancel endpoint must refuse to restore it.
    db.prisma.__fixtures.orders.find((o) => o.id === 1)!.status = OrderStatus.CANCELLED;

    await expect(db.service.cancelOrder(staff, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(db.prisma.__fixtures.orders.find((o) => o.id === 1)!.status).toBe(OrderStatus.CANCELLED);
    // Still deducted exactly once, never restored twice, no extra movements.
    expect(db.prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(2);
    expect(db.prisma.__fixtures.stockMovements).toHaveLength(1);
  });

  it("fails safely and rolls back fully when a source batch no longer exists mid-flight", async () => {
    const db = await buildOrderedDb([
      { id: 52, cartId: 41, shopMedicineId: 202, quantity: 5 },
    ]);
    // Deducted: 31 (4→2), 32 (2→0), 33 (3→0). Then batch 31 is deleted.
    const removed = db.prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!;
    db.prisma.__fixtures.inventoryBatches.splice(
      db.prisma.__fixtures.inventoryBatches.indexOf(removed),
      1,
    );

    await expect(db.service.cancelOrder(staff, 1)).rejects.toBeInstanceOf(ConflictException);

    // Atomic rollback: no batch touched, no INWARD written, order still PENDING.
    expect(db.prisma.__fixtures.inventoryBatches.find((b) => b.id === 32)!.quantity).toBe(0);
    expect(db.prisma.__fixtures.inventoryBatches.find((b) => b.id === 33)!.quantity).toBe(0);
    expect(db.prisma.__fixtures.orders.find((o) => o.id === 1)!.status).toBe(OrderStatus.PENDING);
    expect(db.prisma.__fixtures.stockMovements).toHaveLength(3); // OUTWARD only
  });

  it("restores stock exactly once under concurrent double-cancellation (second attempt gets 409)", async () => {
    const { service, prisma } = await buildOrderedDb();
    await service.cancelOrder(staff, 1);

    await expect(service.cancelOrder(staff, 1)).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
    expect(prisma.__fixtures.stockMovements).toHaveLength(2); // OUTWARD + one INWARD
  });

  it("fails safely (409, full rollback) when another actor changes the status mid-cancellation", async () => {
    const { service, prisma } = await buildOrderedDb();
    // The conditional write (WHERE id AND status = current) matches zero rows.
    (prisma.__tx.order.updateMany as jest.Mock).mockResolvedValueOnce({ count: 0 });

    await expect(service.cancelOrder(staff, 1)).rejects.toBeInstanceOf(ConflictException);

    // The whole transaction rolled back: restore undone, status unchanged.
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(2);
    expect(prisma.__fixtures.orders.find((o) => o.id === 1)!.status).toBe(OrderStatus.PENDING);
    expect(prisma.__fixtures.stockMovements).toHaveLength(1);
  });

  it("customer read interfaces are unchanged after cancellation — the order is still theirs, now CANCELLED", async () => {
    const { service } = await buildOrderedDb();
    await service.cancelOrder(staff, 1);

    const view = await service.findOrder(cust1, 1);
    expect(view.orderId).toBe(1);
    expect(view.status).toBe(OrderStatus.CANCELLED);
    expect(view.subtotal).toBe("180.00");
    expect(view.items).toHaveLength(1);
  });

  it("marks a PENDING payment intent CANCELLED in the SAME transaction as the order cancellation", async () => {
    const { service, prisma } = await buildOrderedDb();
    prisma.__fixtures.payments.push({
      id: 1, orderId: 1, amount: D("180.00"), currency: "INR",
      status: PaymentStatus.PENDING, provider: "MANUAL",
      providerPaymentId: null, providerOrderId: null,
      createdAt: new Date(), updatedAt: new Date(),
    });

    await service.cancelOrder(staff, 1);

    expect(prisma.__fixtures.payments.find((p) => p.orderId === 1)!.status).toBe(PaymentStatus.CANCELLED);
    // Cancellation semantics unchanged.
    expect(prisma.__fixtures.orders.find((o) => o.id === 1)!.status).toBe(OrderStatus.CANCELLED);
    expect(prisma.__fixtures.inventoryBatches.find((b) => b.id === 31)!.quantity).toBe(4);
  });

  it("marks a PROCESSING payment intent CANCELLED on cancellation, but never touches a SUCCEEDED one", async () => {
    const { service, prisma } = await buildOrderedDb();
    prisma.__fixtures.payments.push(
      { id: 1, orderId: 1, amount: D("180.00"), currency: "INR", status: PaymentStatus.PROCESSING, provider: "MANUAL", providerPaymentId: null, providerOrderId: null, createdAt: new Date(), updatedAt: new Date() },
      { id: 2, orderId: 2, amount: D("45.00"), currency: "INR", status: PaymentStatus.SUCCEEDED, provider: "MANUAL", providerPaymentId: "pay_x", providerOrderId: null, createdAt: new Date(), updatedAt: new Date() },
    );

    await service.cancelOrder(staff, 1);

    expect(prisma.__fixtures.payments.find((p) => p.orderId === 1)!.status).toBe(PaymentStatus.CANCELLED);
    // No fake refund: a SUCCEEDED payment is untouched.
    expect(prisma.__fixtures.payments.find((p) => p.orderId === 2)!.status).toBe(PaymentStatus.SUCCEEDED);
  });

  it("fails safely — a payment is NOT marked CANCELLED when the cancellation rolls back", async () => {
    const { service, prisma } = await buildOrderedDb();
    prisma.__fixtures.payments.push({
      id: 1, orderId: 1, amount: D("180.00"), currency: "INR",
      status: PaymentStatus.PENDING, provider: "MANUAL",
      providerPaymentId: null, providerOrderId: null,
      createdAt: new Date(), updatedAt: new Date(),
    });
    // The conditional order write matches zero rows → whole transaction rolls
    // back, including step 5's payment housekeeping.
    (prisma.__tx.order.updateMany as jest.Mock).mockResolvedValueOnce({ count: 0 });

    await expect(service.cancelOrder(staff, 1)).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.__fixtures.payments.find((p) => p.orderId === 1)!.status).toBe(PaymentStatus.PENDING);
    expect(prisma.__fixtures.orders.find((o) => o.id === 1)!.status).toBe(OrderStatus.PENDING);
  });
});
