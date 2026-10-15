import {
  BatchUnavailableError,
  InsufficientStockError,
  StockAllocationService,
} from "../stock-allocation.service";

/**
 * In-memory tests for the ONE allocator both the website and the counter use.
 *
 * The point of these tests is not that stock goes down — it is that it goes
 * down by exactly the right amount when a single sale spans several batches,
 * names a batch, or draws on one batch from two lines. Those are the cases
 * where a wrong `quantityAfter` silently invents stock.
 */

type Batch = {
  id: number;
  medicineId: number;
  batchNumber: string | null;
  expiryDate: Date;
  quantity: number;
};

type Movement = {
  id: number;
  inventoryBatchId: number;
  type: string;
  source: string | null;
  delta: number;
  quantityBefore: number;
  quantityAfter: number;
  referenceNumber: string | null;
};

function buildTx(batches: Batch[], movements: Movement[]) {
  const tx = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...params: any[]) => {
      const sql = strings.join("?");
      if (sql.includes("WHERE medicine_id")) {
        return batches
          .filter((b) => b.medicineId === params[0] && b.quantity > 0)
          .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime() || a.id - b.id)
          .map((b) => ({
            id: b.id,
            medicine_id: b.medicineId,
            batch_number: b.batchNumber,
            expiry_date: b.expiryDate,
            quantity: b.quantity,
          }));
      }
      const batch = batches.find((b) => b.id === params[0]);
      if (!batch) return [];
      return [
        {
          id: batch.id,
          medicine_id: batch.medicineId,
          batch_number: batch.batchNumber,
          expiry_date: batch.expiryDate,
          quantity: batch.quantity,
        },
      ];
    }),
    inventoryBatch: {
      update: jest.fn(async ({ where: { id }, data }: any) => {
        const batch = batches.find((b) => b.id === id)!;
        batch.quantity = data.quantity;
        return batch;
      }),
    },
    stockMovement: {
      create: jest.fn(async ({ data }: any) => {
        const movement = { id: movements.length + 1, ...data };
        movements.push(movement);
        return movement;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        movements.filter(
          (m) =>
            (!where?.referenceNumber || m.referenceNumber === where.referenceNumber) &&
            (!where?.type || m.type === where.type) &&
            (where?.delta?.lt == null || m.delta < where.delta.lt),
        ),
      ),
    },
  };
  return tx;
}

const service = new StockAllocationService({} as any);

const ctx = {
  source: "ONLINE_SALE" as any,
  referenceNumber: "ORDER-1",
  performedBy: "staff@test",
  performedByUserId: 7,
  notes: "Order #1",
};

describe("StockAllocationService.consume", () => {
  it("takes from the soonest-expiring batch first and records one movement", async () => {
    const batches: Batch[] = [
      { id: 1, medicineId: 21, batchNumber: "B-late", expiryDate: new Date("2027-06-01"), quantity: 10 },
    ];
    const movements: Movement[] = [];
    const tx = buildTx(batches, movements);

    const outcomes = await service.consume(
      tx as any,
      [{ medicineId: 21, medicineName: "Med A", quantity: 3 }],
      ctx,
    );

    expect(batches[0].quantity).toBe(7);
    expect(outcomes[0].allocations).toHaveLength(1);
    expect(outcomes[0].allocations[0]).toMatchObject({ take: 3, quantityBefore: 10, quantityAfter: 7 });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      type: "OUTWARD",
      delta: -3,
      source: "ONLINE_SALE",
      referenceNumber: "ORDER-1",
      quantityBefore: 10,
      quantityAfter: 7,
    });
  });

  it("splits one line across batches in FEFO order", async () => {
    const batches: Batch[] = [
      { id: 2, medicineId: 22, batchNumber: "B-may", expiryDate: new Date("2027-05-01"), quantity: 3 },
      { id: 1, medicineId: 22, batchNumber: "B-jan", expiryDate: new Date("2027-01-01"), quantity: 2 },
    ];
    const movements: Movement[] = [];
    const tx = buildTx(batches, movements);

    const outcomes = await service.consume(
      tx as any,
      [{ medicineId: 22, medicineName: "Med B", quantity: 4 }],
      ctx,
    );

    // Jan (2) is used before May (2 of 3), leaving May with 1.
    expect(outcomes[0].allocations.map((a) => a.inventoryBatchId)).toEqual([1, 2]);
    expect(batches.find((b) => b.id === 1)!.quantity).toBe(0);
    expect(batches.find((b) => b.id === 2)!.quantity).toBe(1);
    expect(movements).toHaveLength(2);
  });

  it("throws InsufficientStockError reporting the real locked balance", async () => {
    const batches: Batch[] = [
      { id: 1, medicineId: 21, batchNumber: null, expiryDate: new Date("2027-01-01"), quantity: 2 },
    ];
    const tx = buildTx(batches, []);

    await expect(
      service.consume(tx as any, [{ medicineId: 21, medicineName: "Med A", quantity: 5 }], ctx),
    ).rejects.toMatchObject({ name: "InsufficientStockError", requested: 5, available: 2 });
    expect(batches[0].quantity).toBe(2);
  });

  it("writes nothing when a later line cannot be satisfied (all-or-nothing)", async () => {
    const batches: Batch[] = [
      { id: 1, medicineId: 21, batchNumber: null, expiryDate: new Date("2027-01-01"), quantity: 10 },
      { id: 2, medicineId: 22, batchNumber: null, expiryDate: new Date("2027-01-01"), quantity: 1 },
    ];
    const movements: Movement[] = [];
    const tx = buildTx(batches, movements);

    await expect(
      service.consume(
        tx as any,
        [
          { medicineId: 21, medicineName: "Med A", quantity: 4 },
          { medicineId: 22, medicineName: "Med B", quantity: 5 },
        ],
        ctx,
      ),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    // Even the satisfiable first line left no movement behind.
    expect(movements).toHaveLength(0);
  });

  it("does not invent stock when two lines of one sale draw on the same batch", async () => {
    // The bug this pins: both lines were computed from the pre-sale quantity,
    // so the second write set the batch back to the same figure and the sale
    // silently created the difference.
    const batches: Batch[] = [
      { id: 1, medicineId: 21, batchNumber: null, expiryDate: new Date("2027-01-01"), quantity: 10 },
    ];
    const movements: Movement[] = [];
    const tx = buildTx(batches, movements);

    await service.consume(
      tx as any,
      [
        { medicineId: 21, medicineName: "Med A", quantity: 6 },
        { medicineId: 21, medicineName: "Med A", quantity: 3 },
      ],
      ctx,
    );

    expect(batches[0].quantity).toBe(1);
    expect(movements.map((m) => [m.quantityBefore, m.quantityAfter])).toEqual([
      [10, 4],
      [4, 1],
    ]);
  });

  it("refuses a named batch that belongs to a different medicine", async () => {
    const batches: Batch[] = [
      { id: 1, medicineId: 99, batchNumber: "B1", expiryDate: new Date("2027-01-01"), quantity: 10 },
    ];
    const tx = buildTx(batches, []);

    await expect(
      service.consume(
        tx as any,
        [{ medicineId: 21, medicineName: "Med A", quantity: 1, inventoryBatchId: 1 }],
        ctx,
      ),
    ).rejects.toBeInstanceOf(BatchUnavailableError);
  });

  it("sells only from a named batch when one is given", async () => {
    const batches: Batch[] = [
      { id: 1, medicineId: 21, batchNumber: "B1", expiryDate: new Date("2027-01-01"), quantity: 5 },
      { id: 2, medicineId: 21, batchNumber: "B2", expiryDate: new Date("2027-06-01"), quantity: 50 },
    ];
    const movements: Movement[] = [];
    const tx = buildTx(batches, movements);

    await service.consume(
      tx as any,
      [{ medicineId: 21, medicineName: "Med A", quantity: 3, inventoryBatchId: 1 }],
      ctx,
    );

    expect(batches.find((b) => b.id === 1)!.quantity).toBe(2);
    expect(batches.find((b) => b.id === 2)!.quantity).toBe(50);
    expect(movements[0].inventoryBatchId).toBe(1);
  });
});

describe("StockAllocationService.restoreFromReference", () => {
  it("returns units to the exact batches and stamps its own reference", async () => {
    const batches: Batch[] = [
      { id: 1, medicineId: 21, batchNumber: null, expiryDate: new Date("2027-01-01"), quantity: 4 },
      { id: 2, medicineId: 21, batchNumber: null, expiryDate: new Date("2027-06-01"), quantity: 8 },
    ];
    const movements: Movement[] = [
      { id: 1, inventoryBatchId: 1, type: "OUTWARD", source: "ONLINE_SALE", delta: -2, quantityBefore: 6, quantityAfter: 4, referenceNumber: "ORDER-1" },
      { id: 2, inventoryBatchId: 2, type: "OUTWARD", source: "ONLINE_SALE", delta: -1, quantityBefore: 9, quantityAfter: 8, referenceNumber: "ORDER-1" },
    ];
    const tx = buildTx(batches, movements);

    const result = await service.restoreFromReference(tx as any, "ORDER-1", {
      source: "ORDER_CANCELLATION" as any,
      referenceNumber: "ORDER-1-CANCEL",
      performedBy: "admin@test",
      performedByUserId: 4,
      notes: "Cancelled order #1",
    });

    expect(result).toEqual({ restored: 3, batches: 2 });
    expect(batches.find((b) => b.id === 1)!.quantity).toBe(6);
    expect(batches.find((b) => b.id === 2)!.quantity).toBe(9);
    const restores = movements.filter((m) => m.referenceNumber === "ORDER-1-CANCEL");
    expect(restores).toHaveLength(2);
    expect(restores.every((m) => m.type === "INWARD" && m.source === "ORDER_CANCELLATION")).toBe(true);
  });

  it("reports nothing to restore when the reference has no movements", async () => {
    const tx = buildTx([], []);
    const result = await service.restoreFromReference(tx as any, "ORDER-404", ctx);
    expect(result).toEqual({ restored: 0, batches: 0 });
  });
});
