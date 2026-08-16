import { BadRequestException, NotFoundException } from "@nestjs/common";
import { StockMovementsService } from "../stock-movements.service";
import {
  InventoryBatchRecord,
  StockMovementPrismaClient,
  StockMovementRecord,
  StockMovementTransactionClient,
} from "../stock-movements.types";

/**
 * In-memory fake Prisma client — no real database. Mirrors just enough of
 * the Prisma delegate surface (findUnique/update/create/findMany/count +
 * $transaction) to exercise StockMovementsService's real transaction
 * logic end to end.
 */
function createFakePrisma(initialBatch: InventoryBatchRecord): {
  prisma: StockMovementPrismaClient;
  getBatch: () => InventoryBatchRecord;
  getMovements: () => StockMovementRecord[];
} {
  let batch: InventoryBatchRecord = { ...initialBatch };
  const movements: StockMovementRecord[] = [];
  let nextMovementId = 1;

  const tx: StockMovementTransactionClient = {
    inventoryBatch: {
      findUnique: async ({ where }) => (where.id === batch.id ? { ...batch } : null),
      update: async ({ where, data }) => {
        if (where.id !== batch.id) throw new Error("not found");
        batch = { ...batch, quantity: data.quantity };
        return { ...batch };
      },
    },
    stockMovement: {
      create: async ({ data }) => {
        const record: StockMovementRecord = { id: nextMovementId++, createdAt: new Date(), ...data };
        movements.push(record);
        return record;
      },
      findMany: async ({ where, skip, take }) => {
        const filtered = movements
          .filter((m) => m.inventoryBatchId === where.inventoryBatchId)
          .filter((m) => !where.movementType || m.movementType === where.movementType)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return filtered.slice(skip, skip + take);
      },
      count: async ({ where }) =>
        movements
          .filter((m) => m.inventoryBatchId === where.inventoryBatchId)
          .filter((m) => !where.movementType || m.movementType === where.movementType).length,
    },
  };

  const prisma: StockMovementPrismaClient = {
    ...tx,
    $transaction: async (fn) => fn(tx),
  };

  return { prisma, getBatch: () => batch, getMovements: () => movements };
}

const BASE_BATCH: InventoryBatchRecord = {
  id: 1,
  medicineId: 1,
  batchNumber: "TEST-BATCH-1",
  expiryDate: new Date("2027-01-01"),
  quantity: 100,
  purchasePrice: null,
  sellingPrice: null,
  minimumStockThreshold: 10,
  supplierId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("StockMovementsService", () => {
  it("runs the exact scenario from the task spec", async () => {
    const { prisma, getBatch, getMovements } = createFakePrisma(BASE_BATCH);
    const service = new StockMovementsService(prisma);

    await service.stockIn(1, { quantity: 50 });
    expect(getBatch().quantity).toBe(150);

    await service.stockOut(1, { quantity: 30 });
    expect(getBatch().quantity).toBe(120);

    await expect(service.stockOut(1, { quantity: 200 })).rejects.toBeInstanceOf(BadRequestException);
    expect(getBatch().quantity).toBe(120); // unchanged after rejection

    await service.adjust(1, { targetQuantity: 80 });
    expect(getBatch().quantity).toBe(80);

    // exactly 3 successful movements — the rejected stock-out created none
    const movements = getMovements();
    expect(movements).toHaveLength(3);
    expect(movements.map((m) => m.movementType)).toEqual(["IN", "OUT", "ADJUSTMENT"]);
  });

  it("rejects zero and negative quantities", async () => {
    const { prisma } = createFakePrisma(BASE_BATCH);
    const service = new StockMovementsService(prisma);

    await expect(service.stockIn(1, { quantity: 0 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.stockIn(1, { quantity: -5 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.stockOut(1, { quantity: 0 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a negative adjustment target", async () => {
    const { prisma } = createFakePrisma(BASE_BATCH);
    const service = new StockMovementsService(prisma);

    await expect(service.adjust(1, { targetQuantity: -1 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("404s on a nonexistent inventory batch", async () => {
    const { prisma } = createFakePrisma(BASE_BATCH);
    const service = new StockMovementsService(prisma);

    await expect(service.stockIn(999, { quantity: 10 })).rejects.toBeInstanceOf(NotFoundException);
  });

  it("paginates movement history", async () => {
    const { prisma } = createFakePrisma(BASE_BATCH);
    const service = new StockMovementsService(prisma);

    for (let i = 0; i < 5; i++) await service.stockIn(1, { quantity: 1 });

    const page1 = await service.getMovements(1, { page: 1, pageSize: 2 });
    expect(page1.data).toHaveLength(2);
    expect(page1.meta.total).toBe(5);
    expect(page1.meta.totalPages).toBe(3);
  });
});
