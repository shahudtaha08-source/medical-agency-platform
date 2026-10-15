import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { CatalogImportService } from "./catalog-import.service";
import { ConfirmCatalogImportDto } from "./dto/confirm-catalog-import.dto";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * Phase 3.8E — confirmed catalog import (create-only, atomic).
 *
 * Prisma is mocked in memory. The $transaction mock runs the callback against
 * a mock tx client whose writes are buffered and only merged into the visible
 * "committed" table when the callback resolves — so a throw anywhere really
 * does roll the whole batch back. Every foreign model accessor is a spy that
 * throws if called, proving the write path touches ONLY ShopMedicine.
 */

const D = (v: string | number) => new Prisma.Decimal(v);

interface MedicineFixture {
  id: number;
  name: string;
  mrp: Prisma.Decimal;
  manufacturer: { name: string };
}

const MEDICINES: MedicineFixture[] = [
  { id: 11, name: "Med A", mrp: D("999.00"), manufacturer: { name: "Alpha" } },
  { id: 12, name: "Med B", mrp: D("888.00"), manufacturer: { name: "Beta" } },
  { id: 13, name: "Med C", mrp: D("777.00"), manufacturer: { name: "Gamma" } },
  { id: 14, name: "Med D", mrp: D("666.00"), manufacturer: { name: "Delta" } },
];

interface ShopEntry {
  id: number;
  medicineId: number;
  sellingPrice: Prisma.Decimal;
  discountPercent: Prisma.Decimal | null;
  isActive: boolean;
}

interface HarnessOptions {
  existing?: ShopEntry[];
  /** Throw a Prisma P2002 when creating this medicineId (concurrency race). */
  p2002OnMedicineId?: number;
  /** Throw a generic DB error when creating this medicineId. */
  throwGenericOnMedicineId?: number;
}

const neverCalled = (label: string) =>
  jest.fn(() => {
    throw new Error(`${label} must never be called`);
  });

function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(
    "Unique constraint failed on the fields: (`medicine_id`)",
    { code: "P2002", clientVersion: "5.18.0", meta: { target: ["medicine_id"] } },
  );
}

function buildHarness(options: HarnessOptions = {}) {
  let nextShopId = 1000;
  let committed: ShopEntry[] = [...(options.existing ?? [])];

  const medicineFindMany = jest.fn(
    async ({ where: { id: { in: ids } } }: { where: { id: { in: number[] } } }) =>
      MEDICINES.filter((m) => ids.includes(m.id)),
  );
  const shopMedicineFindMany = jest.fn(
    async ({
      where: { medicineId: { in: ids } },
    }: {
      where: { medicineId: { in: number[] } };
    }) =>
      committed
        .filter((e) => ids.includes(e.medicineId))
        .map((e) => ({ id: e.id, medicineId: e.medicineId })),
  );

  // Foreign / destructive accessors — all must remain untouched.
  const foreignSpies = {
    "medicine.create": neverCalled("medicine.create"),
    "medicine.createMany": neverCalled("medicine.createMany"),
    "medicine.update": neverCalled("medicine.update"),
    "medicine.upsert": neverCalled("medicine.upsert"),
    "medicine.delete": neverCalled("medicine.delete"),
    "medicine.deleteMany": neverCalled("medicine.deleteMany"),
    "shopMedicine.create": neverCalled("shopMedicine.create (direct, must use tx)"),
    "shopMedicine.update": neverCalled("shopMedicine.update"),
    "shopMedicine.upsert": neverCalled("shopMedicine.upsert"),
    "shopMedicine.delete": neverCalled("shopMedicine.delete"),
    "shopMedicine.deleteMany": neverCalled("shopMedicine.deleteMany"),
    "inventoryBatch.create": neverCalled("inventoryBatch.create"),
    "inventoryBatch.update": neverCalled("inventoryBatch.update"),
    "inventoryBatch.updateMany": neverCalled("inventoryBatch.updateMany"),
    "inventoryBatch.delete": neverCalled("inventoryBatch.delete"),
    "stockMovement.create": neverCalled("stockMovement.create"),
    "cartItem.create": neverCalled("cartItem.create"),
    "cartItem.update": neverCalled("cartItem.update"),
    "cartItem.deleteMany": neverCalled("cartItem.deleteMany"),
    "order.create": neverCalled("order.create"),
  };

  function buildTx() {
    const txPending: ShopEntry[] = [];
    const tx = {
      shopMedicine: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const medicineId = data.medicineId as number;
          if (options.p2002OnMedicineId === medicineId) throw uniqueViolation();
          if (options.throwGenericOnMedicineId === medicineId) {
            throw new Error("simulated database failure");
          }
          const entry: ShopEntry = {
            id: nextShopId++,
            medicineId,
            sellingPrice: D(data.sellingPrice as number),
            discountPercent:
              data.discountPercent === null || data.discountPercent === undefined
                ? null
                : D(data.discountPercent as number),
            isActive: data.isActive as boolean,
          };
          txPending.push(entry);
          return entry;
        }),
        update: foreignSpies["shopMedicine.update"],
        upsert: foreignSpies["shopMedicine.upsert"],
        delete: foreignSpies["shopMedicine.delete"],
      },
      medicine: {
        create: foreignSpies["medicine.create"],
        createMany: foreignSpies["medicine.createMany"],
      },
      inventoryBatch: {
        create: foreignSpies["inventoryBatch.create"],
        update: foreignSpies["inventoryBatch.update"],
        updateMany: foreignSpies["inventoryBatch.updateMany"],
        delete: foreignSpies["inventoryBatch.delete"],
      },
      stockMovement: { create: foreignSpies["stockMovement.create"] },
      cartItem: {
        create: foreignSpies["cartItem.create"],
        update: foreignSpies["cartItem.update"],
        deleteMany: foreignSpies["cartItem.deleteMany"],
      },
      order: { create: foreignSpies["order.create"] },
    };
    return { tx, txPending };
  }

  const transaction = jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const { tx, txPending } = buildTx();
    const result = await fn(tx);
    // Commit only after the callback (the whole transaction) succeeds.
    committed = [...committed, ...txPending];
    return result;
  });

  const prisma = {
    medicine: {
      findMany: medicineFindMany,
      create: foreignSpies["medicine.create"],
      createMany: foreignSpies["medicine.createMany"],
      update: foreignSpies["medicine.update"],
      upsert: foreignSpies["medicine.upsert"],
      delete: foreignSpies["medicine.delete"],
      deleteMany: foreignSpies["medicine.deleteMany"],
    },
    shopMedicine: {
      findMany: shopMedicineFindMany,
      create: foreignSpies["shopMedicine.create"],
      update: foreignSpies["shopMedicine.update"],
      upsert: foreignSpies["shopMedicine.upsert"],
      delete: foreignSpies["shopMedicine.delete"],
      deleteMany: foreignSpies["shopMedicine.deleteMany"],
    },
    inventoryBatch: {
      create: foreignSpies["inventoryBatch.create"],
      update: foreignSpies["inventoryBatch.update"],
      updateMany: foreignSpies["inventoryBatch.updateMany"],
      delete: foreignSpies["inventoryBatch.delete"],
    },
    stockMovement: { create: foreignSpies["stockMovement.create"] },
    cartItem: {
      create: foreignSpies["cartItem.create"],
      update: foreignSpies["cartItem.update"],
      deleteMany: foreignSpies["cartItem.deleteMany"],
    },
    order: { create: foreignSpies["order.create"] },
    $transaction: transaction,
  };

  const service = new CatalogImportService(prisma as unknown as PrismaService);

  return {
    service,
    transaction,
    medicineFindMany,
    shopMedicineFindMany,
    foreignSpies,
    get committed() {
      return committed;
    },
    assertNoForeignWrites() {
      const touched = Object.entries(foreignSpies)
        .map(([name, spy]) => [name, spy.mock.calls.length] as const)
        .filter(([, calls]) => calls > 0);
      expect(touched).toEqual([]);
    },
  };
}

const dto = (rows: Array<Record<string, unknown>>) =>
  ({ rows } as unknown as ConfirmCatalogImportDto);

const entry = (
  medicineId: number,
  over: Partial<Omit<ShopEntry, "id" | "medicineId">> = {},
): ShopEntry => ({
  id: 900 + medicineId,
  medicineId,
  sellingPrice: D("10.00"),
  discountPercent: null,
  isActive: true,
  ...over,
});

describe("CatalogImportService.confirm — happy path", () => {
  it("creates one ShopMedicine per reviewed row and returns created summaries", async () => {
    const h = buildHarness();
    const result = await h.service.confirm(
      dto([
        { sourceRowNumber: 1, medicineId: 11, sellingPrice: 100, discountPercent: 10, isActive: true },
        { sourceRowNumber: 5, medicineId: 12, sellingPrice: 50 },
      ]),
    );

    expect(result.requestedRows).toBe(2);
    expect(result.createdRows).toBe(2);
    expect(result.created).toHaveLength(2);

    expect(result.created[0]).toEqual({
      sourceRowNumber: 1,
      medicineId: 11,
      shopMedicineId: 1000,
      medicineName: "Med A",
      manufacturerName: "Alpha",
      sellingPrice: "100.00",
      discountPercent: "10.00",
      finalPrice: "90.00",
      isActive: true,
    });
    expect(result.created[1]).toEqual({
      sourceRowNumber: 5,
      medicineId: 12,
      shopMedicineId: 1001,
      medicineName: "Med B",
      manufacturerName: "Beta",
      sellingPrice: "50.00",
      discountPercent: null,
      finalPrice: "50.00",
      isActive: true,
    });

    expect(h.committed).toHaveLength(2);
    expect(h.transaction).toHaveBeenCalledTimes(1);
    h.assertNoForeignWrites();
  });

  it("preserves request order and sourceRowNumber mapping", async () => {
    const h = buildHarness();
    const result = await h.service.confirm(
      dto([
        { sourceRowNumber: 30, medicineId: 13, sellingPrice: 1 },
        { sourceRowNumber: 10, medicineId: 11, sellingPrice: 2 },
      ]),
    );
    expect(result.created.map((r) => r.sourceRowNumber)).toEqual([30, 10]);
    expect(result.created.map((r) => r.medicineId)).toEqual([13, 11]);
  });

  it("honours isActive=false and defaults it to true when omitted", async () => {
    const h = buildHarness();
    const result = await h.service.confirm(
      dto([
        { sourceRowNumber: 1, medicineId: 11, sellingPrice: 10, isActive: false },
        { sourceRowNumber: 2, medicineId: 12, sellingPrice: 10 },
      ]),
    );
    expect(result.created[0].isActive).toBe(false);
    expect(result.created[1].isActive).toBe(true);
    expect(h.committed.map((e) => e.isActive)).toEqual([false, true]);
  });

  it("stores null when no discount is supplied (no 0-vs-null ambiguity)", async () => {
    const h = buildHarness();
    await h.service.confirm(dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 }]));
    expect(h.committed[0].discountPercent).toBeNull();
  });

  it("derives finalPrice server-side from the request's shop fields, never Master MRP", async () => {
    const h = buildHarness();
    const result = await h.service.confirm(
      dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 20, discountPercent: 25 }]),
    );
    // Med A has an MRP of 999.00 — irrelevant to shop pricing.
    expect(result.created[0].sellingPrice).toBe("20.00");
    expect(result.created[0].finalPrice).toBe("15.00");
  });

  it("re-reads medicines with one bounded query that never selects MRP", async () => {
    const h = buildHarness();
    await h.service.confirm(
      dto([
        { sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 },
        { sourceRowNumber: 2, medicineId: 12, sellingPrice: 10 },
      ]),
    );
    expect(h.medicineFindMany).toHaveBeenCalledTimes(1);
    expect(h.shopMedicineFindMany).toHaveBeenCalledTimes(1);
    const select = h.medicineFindMany.mock.calls[0][0].select as Record<string, unknown>;
    expect(select.mrp).toBeUndefined();
  });
});

describe("CatalogImportService.confirm — create-only and zero unexpected writes", () => {
  it("never creates a Master Medicine record", async () => {
    const h = buildHarness();
    await h.service.confirm(dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 }]));
    expect(h.foreignSpies["medicine.create"]).not.toHaveBeenCalled();
    expect(h.foreignSpies["medicine.createMany"]).not.toHaveBeenCalled();
  });

  it("never updates or deletes a ShopMedicine (create-only)", async () => {
    const h = buildHarness();
    await h.service.confirm(dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 }]));
    expect(h.foreignSpies["shopMedicine.update"]).not.toHaveBeenCalled();
    expect(h.foreignSpies["shopMedicine.upsert"]).not.toHaveBeenCalled();
    expect(h.foreignSpies["shopMedicine.delete"]).not.toHaveBeenCalled();
    expect(h.foreignSpies["shopMedicine.deleteMany"]).not.toHaveBeenCalled();
  });

  it("never touches inventory, stock movements, cart, or orders", async () => {
    const h = buildHarness();
    await h.service.confirm(
      dto([
        { sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 },
        { sourceRowNumber: 2, medicineId: 12, sellingPrice: 10 },
      ]),
    );
    h.assertNoForeignWrites();
  });
});

describe("CatalogImportService.confirm — validation happens before any write", () => {
  it("rejects an empty batch with 400 without opening a transaction", async () => {
    const h = buildHarness();
    await expect(h.service.confirm(dto([]))).rejects.toBeInstanceOf(BadRequestException);
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.committed).toHaveLength(0);
  });

  it("rejects a negative sellingPrice defensively at the service boundary", async () => {
    const h = buildHarness();
    await expect(
      h.service.confirm(dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: -5 }])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it("rejects an out-of-range discountPercent defensively", async () => {
    const h = buildHarness();
    await expect(
      h.service.confirm(
        dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 10, discountPercent: 150 }]),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.confirm(
        dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 10, discountPercent: -1 }]),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it("rejects a non-integer medicineId defensively", async () => {
    const h = buildHarness();
    await expect(
      h.service.confirm(dto([{ sourceRowNumber: 1, medicineId: 1.5, sellingPrice: 10 }])),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a non-boolean isActive defensively", async () => {
    const h = buildHarness();
    await expect(
      h.service.confirm(
        dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 10, isActive: "yes" }]),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a duplicate medicineId in one request with 409 and writes nothing", async () => {
    const h = buildHarness();
    const error = await h.service
      .confirm(
        dto([
          { sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 },
          { sourceRowNumber: 2, medicineId: 11, sellingPrice: 20 },
        ]),
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toContain("more than once");
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.committed).toHaveLength(0);
  });

  it("rejects an unknown medicineId with 404 and writes nothing", async () => {
    const h = buildHarness();
    const error = await h.service
      .confirm(
        dto([
          { sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 },
          { sourceRowNumber: 2, medicineId: 999, sellingPrice: 10 },
        ]),
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).message).toContain("999");
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.committed).toHaveLength(0);
  });

  it("rejects a medicine already in the Shop Catalog with 409 (create-only)", async () => {
    const h = buildHarness({ existing: [entry(12)] });
    const error = await h.service
      .confirm(dto([{ sourceRowNumber: 1, medicineId: 12, sellingPrice: 10 }]))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toContain("create-only");
    expect(h.transaction).not.toHaveBeenCalled();
    expect(h.committed).toHaveLength(1); // the pre-existing entry only
  });
});

describe("CatalogImportService.confirm — atomicity and concurrency", () => {
  it("A valid, B valid, C existing, D valid → 0 created (whole batch aborts)", async () => {
    const h = buildHarness({ existing: [entry(13)] });
    const error = await h.service
      .confirm(
        dto([
          { sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 },
          { sourceRowNumber: 2, medicineId: 12, sellingPrice: 10 },
          { sourceRowNumber: 3, medicineId: 13, sellingPrice: 10 },
          { sourceRowNumber: 4, medicineId: 14, sellingPrice: 10 },
        ]),
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    // No new rows at all — only the pre-existing entry remains.
    expect(h.committed).toHaveLength(1);
    expect(h.committed[0].medicineId).toBe(13);
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it("rolls the whole batch back when a later create fails", async () => {
    const h = buildHarness({ throwGenericOnMedicineId: 12 });
    await expect(
      h.service.confirm(
        dto([
          { sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 },
          { sourceRowNumber: 2, medicineId: 12, sellingPrice: 10 },
          { sourceRowNumber: 3, medicineId: 13, sellingPrice: 10 },
        ]),
      ),
    ).rejects.toThrow("simulated database failure");
    // Row 11 was buffered but never committed — full rollback.
    expect(h.committed).toHaveLength(0);
  });

  it("maps a unique-constraint race (P2002) to 409 and rolls everything back", async () => {
    const h = buildHarness({ p2002OnMedicineId: 12 });
    const error = await h.service
      .confirm(
        dto([
          { sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 },
          { sourceRowNumber: 2, medicineId: 12, sellingPrice: 10 },
        ]),
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).message).toContain("concurrently");
    expect(h.committed).toHaveLength(0);
  });

  it("rethrows unexpected errors untouched", async () => {
    const h = buildHarness();
    h.transaction.mockRejectedValueOnce(new Error("boom"));
    await expect(
      h.service.confirm(dto([{ sourceRowNumber: 1, medicineId: 11, sellingPrice: 10 }])),
    ).rejects.toThrow("boom");
  });
});
