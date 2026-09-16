import {
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { CartService } from "./cart.service";
import { computeFinalPrice } from "../shop-catalog/pricing";

/**
 * In-memory unit tests for CartService (Phase 3.1).
 *
 * All Prisma behavior is mocked with plain objects over static fixture
 * data — NO database is touched, no records are created anywhere.
 *
 * Fixture model mirrors the live relations:
 *   carts (userId UNIQUE) → cart_items → shop_medicines → medicines
 * with stock derived from inventory_batches summed per medicineId.
 */

const D = (v: string) => new Prisma.Decimal(v);

let clock = 0;
const ts = () => new Date(++clock);

type FixtureShopMedicine = {
  id: number;
  medicineId: number;
  sellingPrice: Prisma.Decimal;
  discountPercent: Prisma.Decimal | null;
  isActive: boolean;
  medicine: { id: number; name: string; packSizeRaw: string; manufacturer: { name: string } };
};

type FixtureItem = {
  id: number;
  cartId: number;
  shopMedicineId: number;
  quantity: number;
  createdAt: Date;
  updatedAt: Date;
};

type FixtureCart = { id: number; userId: number; createdAt: Date; updatedAt: Date };

function buildDb() {
  const shopMedicines: FixtureShopMedicine[] = [
    {
      id: 101,
      medicineId: 11,
      sellingPrice: D("19.00"),
      discountPercent: D("10.00"),
      isActive: true,
      medicine: { id: 11, name: "Dolo 650 Tablet", packSizeRaw: "Strip of 15 tablets", manufacturer: { name: "Micro Labs" } },
    },
    {
      id: 102,
      medicineId: 12,
      sellingPrice: D("50.00"),
      discountPercent: null,
      isActive: true,
      medicine: { id: 12, name: "Azithral 500 Tablet", packSizeRaw: "Strip of 5 tablets", manufacturer: { name: "Alembic" } },
    },
    {
      id: 103,
      medicineId: 13,
      sellingPrice: D("30.00"),
      discountPercent: null,
      isActive: false, // deactivated shop entry
      medicine: { id: 13, name: "Inactive Med Tablet", packSizeRaw: "Strip of 10", manufacturer: { name: "X Pharma" } },
    },
    {
      id: 104,
      medicineId: 14,
      sellingPrice: D("50.00"),
      discountPercent: null,
      isActive: true,
      medicine: { id: 14, name: "Cetrizine 10 Tablet", packSizeRaw: "Strip of 10", manufacturer: { name: "Cipla" } },
    },
  ];

  const inventoryBatches: Array<{ id: number; medicineId: number; quantity: number }> = [
    { id: 1, medicineId: 11, quantity: 4 }, // Dolo batches → 5 total
    { id: 2, medicineId: 11, quantity: 1 },
    { id: 3, medicineId: 13, quantity: 10 },
    { id: 4, medicineId: 14, quantity: 10 },
    // medicineId 12: no batches → OUT_OF_STOCK territory
  ];

  const carts: FixtureCart[] = [];
  const cartItems: FixtureItem[] = [];
  let nextCartId = 1;
  let nextItemId = 1;

  /** Attach shopMedicine (+ medicine) to items the way Prisma includes would. */
  const withIncludes = (cart: FixtureCart) => ({
    ...cart,
    items: cartItems
      .filter((i) => i.cartId === cart.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((i) => ({
        ...i,
        shopMedicine: shopMedicines.find((s) => s.id === i.shopMedicineId)!,
      })),
  });

  const prisma = {
    cart: {
      findUnique: jest.fn(async ({ where: { userId } }: any) => {
        const cart = carts.find((c) => c.userId === userId);
        return cart ? withIncludes(cart) : null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where: { id } }: any) => {
        const cart = carts.find((c) => c.id === id);
        if (!cart) throw new Error("cart not found");
        return withIncludes(cart);
      }),
      create: jest.fn(async ({ data }: any) => {
        if (carts.some((c) => c.userId === data.userId)) {
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
            code: "P2002",
            clientVersion: "test",
          });
        }
        const cart = { id: nextCartId++, createdAt: ts(), updatedAt: ts(), ...data };
        carts.push(cart);
        return withIncludes(cart);
      }),
    },
    cartItem: {
      findUnique: jest.fn(async ({ where }: any) => {
        const key = where.cart_items_cart_id_shop_medicine_id_key;
        if (!key) return null;
        return (
          cartItems.find(
            (i) => i.cartId === key.cartId && i.shopMedicineId === key.shopMedicineId,
          ) ?? null
        );
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        // Mirrors Prisma's nested where { id, cart: { is: { userId } } } +
        // include shopMedicine: an item is only visible when its cart belongs
        // to this user, and the result carries the joined shopMedicine.
        const item = cartItems.find((i) => i.id === where.id);
        if (!item) return null;
        const owner = carts.find((c) => c.id === item.cartId);
        if (!owner || owner.userId !== where.cart?.is?.userId) return null;
        return { ...item, shopMedicine: shopMedicines.find((s) => s.id === item.shopMedicineId)! };
      }),
      // Ownership-aware delete: deleteMany where { id, cart: { userId } }
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = cartItems.length;
        for (let i = cartItems.length - 1; i >= 0; i--) {
          const item = cartItems[i];
          const owner = carts.find((c) => c.id === item.cartId);
          if (item.id === where.id && owner && owner.userId === where.cart.userId) {
            cartItems.splice(i, 1);
          }
        }
        return { count: before - cartItems.length };
      }),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const key = where.cart_items_cart_id_shop_medicine_id_key;
        const existing = cartItems.find(
          (i) => i.cartId === key.cartId && i.shopMedicineId === key.shopMedicineId,
        );
        if (existing) {
          existing.quantity = update.quantity;
          existing.updatedAt = ts();
          return existing;
        }
        const created: FixtureItem = { id: nextItemId++, createdAt: ts(), updatedAt: ts(), ...create };
        cartItems.push(created);
        return created;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const item = cartItems.find((i) => i.id === where.id);
        if (!item) throw new Error("not found");
        Object.assign(item, data, { updatedAt: ts() });
        return item;
      }),
    },
    shopMedicine: {
      findUnique: jest.fn(async ({ where: { id } }: any) =>
        shopMedicines.find((s) => s.id === id) ?? null,
      ),
    },
    inventoryBatch: {
      groupBy: jest.fn(async ({ where }: any) => {
        const ids: number[] = where.medicineId.in;
        const byId = new Map<number, number>();
        for (const b of inventoryBatches) {
          if (ids.includes(b.medicineId)) {
            byId.set(b.medicineId, (byId.get(b.medicineId) ?? 0) + b.quantity);
          }
        }
        return Array.from(byId, ([medicineId, quantity]) => ({
          medicineId,
          _sum: { quantity },
        }));
      }),
    },
    $transaction: jest.fn(async (ops: any[]) => {
      const results: any[] = [];
      for (const op of ops) results.push(await op);
      return results;
    }),
  };

  return { service: new CartService(prisma as any), prisma, carts, cartItems, shopMedicines, inventoryBatches };
}

// ------------------------------------------------------------------- tests

const CUSTOMER = 1; // authenticated customer under test
const OTHER = 2; // a different customer

describe("CartService (unit, in-memory)", () => {
  it("creates an empty cart lazily on first access and returns a zero subtotal", async () => {
    const { service } = buildDb();

    const cart = await service.getCart(CUSTOMER);

    expect(cart.itemsCount).toBe(0);
    expect(cart.subtotal).toBe("0.00");
    expect(cart.items).toEqual([]);
  });

  it("does not create duplicate carts on repeated access", async () => {
    const { service, carts } = buildDb();

    await service.getCart(CUSTOMER);
    await service.getCart(CUSTOMER);

    expect(carts.filter((c) => c.userId === CUSTOMER)).toHaveLength(1);
  });

  it("adds an active ShopMedicine and computes finalPrice + lineTotal server-side", async () => {
    const { service, cartItems } = buildDb();

    const cart = await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 2 });

    // sellingPrice 19.00, discount 10% → finalPrice 17.10, lineTotal 34.20
    expect(cart.items).toHaveLength(1);
    const item = cart.items[0];
    expect(item.shopMedicineId).toBe(101);
    expect(item.sellingPrice).toBe("19.00");
    expect(item.discountPercent).toBe("10.00");
    expect(item.finalPrice).toBe("17.10");
    expect(item.lineTotal).toBe("34.20");
    expect(item.quantity).toBe(2);
    expect(item.availabilityState).toBe("ACTIVE");
    expect(cartItems).toHaveLength(1); // no duplicates
    expect(cart.subtotal).toBe("34.20");
  });

  it("combines quantity when the same ShopMedicine is added again (no duplicate row)", async () => {
    const { service, cartItems } = buildDb();

    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 2 });
    const cart = await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 3 });

    expect(cartItems).toHaveLength(1);
    expect(cart.items[0].quantity).toBe(5);
  });

  it("rejects adding when the COMBINED quantity exceeds available stock", async () => {
    const { service, cartItems } = buildDb();
    // Dolo (medicineId 11) has 5 in stock
    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 3 });

    await expect(
      service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 3 }), // 6 > 5
    ).rejects.toThrow(/exceeds available stock/);
    // The first add survived untouched.
    expect(cartItems).toHaveLength(1);
    expect(cartItems[0].quantity).toBe(3);
  });

  it("rejects adding an inactive ShopMedicine", async () => {
    const { service } = buildDb();

    await expect(
      service.addItem(CUSTOMER, { shopMedicineId: 103, quantity: 1 }),
    ).rejects.toThrow(/unavailable/);
  });

  it("rejects adding a nonexistent ShopMedicine with 404", async () => {
    const { service } = buildDb();

    await expect(
      service.addItem(CUSTOMER, { shopMedicineId: 9999, quantity: 1 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("rejects quantity 0 / negative / decimal at the service level too", async () => {
    const { service } = buildDb();

    for (const quantity of [0, -1, 1.5]) {
      await expect(
        service.addItem(CUSTOMER, { shopMedicineId: 101, quantity } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it("updates quantity for an owned item and allows exactly the available stock", async () => {
    const { service } = buildDb();

    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 1 });
    const cart = await service.updateItem(CUSTOMER, 1, { quantity: 5 });

    expect(cart.items[0].quantity).toBe(5); // exactly at available stock (5)
  });

  it("rejects an update above available stock", async () => {
    const { service } = buildDb();

    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 1 });

    await expect(
      service.updateItem(CUSTOMER, 1, { quantity: 6 }),
    ).rejects.toThrow(/exceeds available stock/);
  });

  it("rejects an update to quantity 0 (DELETE is the removal path)", async () => {
    const { service } = buildDb();

    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 1 });

    await expect(
      service.updateItem(CUSTOMER, 1, { quantity: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("treats another customer's cart item as not found (ownership enforced, no leak)", async () => {
    const { service, cartItems } = buildDb();

    // CUSTOMER owns item 1 (created via add below); OTHER tries to touch it.
    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 2 });

    await expect(
      service.updateItem(OTHER, 1, { quantity: 4 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.removeItem(OTHER, 1),
    ).rejects.toBeInstanceOf(NotFoundException);

    // CUSTOMER still sees it — nothing was modified.
    const cart = await service.getCart(CUSTOMER);
    expect(cart.items[0].quantity).toBe(2);
    expect(cartItems).toHaveLength(1);
  });

  it("removes an owned item via DELETE", async () => {
    const { service } = buildDb();

    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 2 });
    const cart = await service.removeItem(CUSTOMER, 1);

    expect(cart.itemsCount).toBe(0);
    expect(cart.subtotal).toBe("0.00");
  });

  it("reports INACTIVE for an existing item whose ShopMedicine was later deactivated (not deleted)", async () => {
    const { service, shopMedicines } = buildDb();

    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 2 });
    shopMedicines.find((s) => s.id === 101)!.isActive = false;

    const cart = await service.getCart(CUSTOMER);
    expect(cart.items[0].availabilityState).toBe("INACTIVE");
    expect(cart.itemsCount).toBe(1); // still inspectable, not silently removed
  });

  it("reports OUT_OF_STOCK and INSUFFICIENT_STOCK from live inventory", async () => {
    const { service, inventoryBatches } = buildDb();

    // Add Dolo (5 in stock), then drain inventory to 0 → OUT_OF_STOCK.
    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 2 });
    inventoryBatches.length = 0;

    let cart = await service.getCart(CUSTOMER);
    expect(cart.items[0].availabilityState).toBe("OUT_OF_STOCK");

    // Restore 1 unit → INSUFFICIENT_STOCK (cart wants 2).
    inventoryBatches.push({ id: 9, medicineId: 11, quantity: 1 });
    cart = await service.getCart(CUSTOMER);
    expect(cart.items[0].availabilityState).toBe("INSUFFICIENT_STOCK");
  });

  it("reports OUT_OF_STOCK for a shop entry with no inventory batches at all", async () => {
    const { service, inventoryBatches, shopMedicines } = buildDb();

    // Give the fixture shop entry 102 (medicineId 12, no batches) a cart row
    // via its own service path once stock "exists", then remove stock again:
    inventoryBatches.push({ id: 8, medicineId: 12, quantity: 3 });
    await service.addItem(CUSTOMER, { shopMedicineId: 102, quantity: 1 });
    inventoryBatches.pop(); // back to zero batches for medicineId 12

    const cart = await service.getCart(CUSTOMER);
    const item = cart.items.find((i) => i.shopMedicineId === 102)!;
    expect(item.availabilityState).toBe("OUT_OF_STOCK");
    expect(shopMedicines.find((s) => s.id === 102)!.isActive).toBe(true);
  });

  it("computes the subtotal from the same server-side pricing as line totals", async () => {
    const { service } = buildDb();

    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 2 }); // 17.10 × 2 = 34.20
    await service.addItem(CUSTOMER, { shopMedicineId: 104, quantity: 3 }); // 50.00 × 3 = 150.00

    const cart = await service.getCart(CUSTOMER);
    expect(cart.subtotal).toBe("184.20");
    expect(cart.items[0].lineTotal).toBe("34.20");
    expect(cart.items[1].lineTotal).toBe("150.00");
  });

  it("never exposes Master MRP — pricing fields come only from ShopMedicine", async () => {
    const { service } = buildDb();

    const cart = await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 1 });
    const item = cart.items[0];
    expect(item.finalPrice).toBe(computeFinalPrice(D("19.00"), D("10.00")));
    expect(JSON.stringify(item)).not.toContain("mrp");
  });

  it("never mutates inventory batches or creates stock movements (mock proves it)", async () => {
    const { service, inventoryBatches, prisma } = buildDb();
    const before = JSON.stringify(inventoryBatches);

    await service.addItem(CUSTOMER, { shopMedicineId: 101, quantity: 2 });
    await service.updateItem(CUSTOMER, 1, { quantity: 3 });
    await service.removeItem(CUSTOMER, 1);

    expect(JSON.stringify(inventoryBatches)).toBe(before);
    // The cart mock exposes ONLY the models the service is allowed to touch:
    // no inventoryBatch mutation method and no stockMovement model at all.
    expect((prisma.inventoryBatch as any).update).toBeUndefined();
    expect((prisma.inventoryBatch as any).upsert).toBeUndefined();
    expect((prisma as any).stockMovement).toBeUndefined();
  });
});
