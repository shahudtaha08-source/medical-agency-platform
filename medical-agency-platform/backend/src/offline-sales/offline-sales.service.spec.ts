import { ConflictException, BadRequestException } from "@nestjs/common";
import { OfflineSalesService } from "./offline-sales.service";
import { StockAllocationService } from "../inventory/stock-allocation.service";
import { Prisma } from "@prisma/client";

/**
 * In-memory tests for counter sales (Phase 6.2).
 *
 * The counter and the website share ONE stock pool, so what matters here is:
 * a recorded sale actually decrements the shared batch, a void puts the units
 * back in the EXACT batch, and the money rules are checked before stock moves.
 */

function buildDb() {
  const medicines = [
    { id: 21, name: "Med A", packSizeRaw: "Strip of 10", manufacturer: { name: "Alpha" } },
    { id: 22, name: "Med B", packSizeRaw: "Strip of 5", manufacturer: { name: "Beta" } },
  ];
  const batches = [
    { id: 31, medicineId: 21, batchNumber: "B-A", expiryDate: new Date("2027-01-01"), quantity: 10 },
    { id: 32, medicineId: 22, batchNumber: "B-B", expiryDate: new Date("2027-06-01"), quantity: 50 },
  ];
  const movements: any[] = [];
  const sales: any[] = [];
  const saleItems: any[] = [];
  let nextSaleId = 1;
  let nextItemId = 1;
  let sequence = 0;

  const tx: any = {
    offlineSaleSequence: {
      upsert: jest.fn(async () => ({ lastSequence: ++sequence })),
    },
    inventoryBatch: {
      findMany: jest.fn(async ({ where: { id } }: any) =>
        batches
          .filter((b) => id.in.includes(b.id))
          .map((b) => ({ id: b.id, medicineId: b.medicineId })),
      ),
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
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...params: any[]) => {
      const sql = strings.join("?");
      if (sql.includes("FROM offline_sales")) {
        const sale = sales.find((s) => s.id === params[0]);
        return sale
          ? [{ id: sale.id, status: sale.status, reference_number: sale.referenceNumber }]
          : [];
      }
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
      return batch
        ? [
            {
              id: batch.id,
              medicine_id: batch.medicineId,
              batch_number: batch.batchNumber,
              expiry_date: batch.expiryDate,
              quantity: batch.quantity,
            },
          ]
        : [];
    }),
    offlineSale: {
      create: jest.fn(async ({ data }: any) => {
        const sale = {
          id: nextSaleId++,
          referenceNumber: data.referenceNumber,
          status: data.status,
          financialYear: data.financialYear,
          customerName: data.customerName ?? null,
          customerPhone: data.customerPhone ?? null,
          customerEmail: data.customerEmail ?? null,
          notes: data.notes ?? null,
          subtotal: new Prisma.Decimal(data.subtotal),
          discountTotal: new Prisma.Decimal(data.discountTotal),
          grandTotal: new Prisma.Decimal(data.grandTotal),
          recordedById: data.recordedById,
          recordedByEmail: data.recordedByEmail,
          createdAt: new Date(),
          voidedAt: null,
          voidedByEmail: null,
          voidReason: null,
          items: [] as any[],
        };
        for (const item of data.items.create) {
          const row = { id: nextItemId++, offlineSaleId: sale.id, ...item };
          saleItems.push(row);
          sale.items.push(row);
        }
        sales.push(sale);
        return sale;
      }),
      update: jest.fn(async ({ where: { id }, data }: any) => {
        const sale = sales.find((s) => s.id === id)!;
        Object.assign(sale, data);
        return sale;
      }),
    },
  };

  const prisma: any = {
    medicine: {
      findMany: jest.fn(async ({ where: { id } }: any) =>
        medicines.filter((m) => id.in.includes(m.id)),
      ),
    },
    // Models rollback to the pre-transaction state on throw.
    $transaction: jest.fn(async (fn: (t: any) => Promise<any>) => {
      const snapshot = {
        batches: batches.map((b) => ({ ...b })),
        movements: movements.map((m) => ({ ...m })),
        sales: sales.map((s) => ({ ...s, items: [...s.items] })),
        saleItems: [...saleItems],
        sequence,
      };
      try {
        return await fn(tx);
      } catch (err) {
        batches.splice(0, batches.length, ...snapshot.batches);
        movements.splice(0, movements.length, ...snapshot.movements);
        sales.splice(0, sales.length, ...snapshot.sales);
        saleItems.splice(0, saleItems.length, ...snapshot.saleItems);
        sequence = snapshot.sequence;
        throw err;
      }
    }),
    __fixtures: { medicines, batches, movements, sales, saleItems },
  };

  const service = new OfflineSalesService(prisma, new StockAllocationService(prisma));
  return { service, prisma };
}

const actor = { id: 7, email: "staff@test" };

describe("OfflineSalesService.create", () => {
  it("records a cash sale, decrements the shared batch and writes an OFFLINE_SALE movement", async () => {
    const { service, prisma } = buildDb();

    const sale = await service.create(
      { items: [{ medicineId: 21, quantity: 4, unitPrice: 85.5 }] },
      actor,
    );

    expect(sale.referenceNumber).toMatch(/^CS\/\d{4}-\d{2}\/000001$/);
    expect(sale.totals.grandTotal).toBe(342);
    expect(prisma.__fixtures.batches.find((b: any) => b.id === 31)!.quantity).toBe(6);
    expect(prisma.__fixtures.movements).toHaveLength(1);
    expect(prisma.__fixtures.movements[0]).toMatchObject({
      type: "OUTWARD",
      source: "OFFLINE_SALE",
      delta: -4,
      performedByUserId: 7,
    });
    // The audit line records stock before -> after.
    expect(sale.items[0]).toMatchObject({ quantity: 4, quantityBefore: 10, quantityAfter: 6 });
  });

  it("allocates FEFO when no batch is named and splits across batches", async () => {
    const { service, prisma } = buildDb();
    // Add an earlier-expiring batch for Med A holding 2 units.
    prisma.__fixtures.batches.push({
      id: 33,
      medicineId: 21,
      batchNumber: "B-old",
      expiryDate: new Date("2026-12-01"),
      quantity: 2,
    });

    const sale = await service.create(
      { items: [{ medicineId: 21, quantity: 5, unitPrice: 20 }] },
      actor,
    );

    // 2 from the earliest batch, 3 from the next: two audit lines.
    expect(sale.items).toHaveLength(2);
    expect(sale.items.map((i: any) => [i.inventoryBatchId, i.quantity])).toEqual([
      [33, 2],
      [31, 3],
    ]);
    expect(prisma.__fixtures.batches.find((b: any) => b.id === 31)!.quantity).toBe(7);
    expect(prisma.__fixtures.batches.find((b: any) => b.id === 33)!.quantity).toBe(0);
  });

  it("rejects the whole sale and restores stock when any line is short", async () => {
    const { service, prisma } = buildDb();

    await expect(
      service.create(
        {
          items: [
            { medicineId: 21, quantity: 1, unitPrice: 10 },
            { medicineId: 22, quantity: 999, unitPrice: 10 },
          ],
        },
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.__fixtures.batches.find((b: any) => b.id === 31)!.quantity).toBe(10);
    expect(prisma.__fixtures.movements).toHaveLength(0);
    expect(prisma.__fixtures.sales).toHaveLength(0);
  });

  it("checks the discount against the total before any stock is touched", async () => {
    const { service, prisma } = buildDb();

    await expect(
      service.create(
        { items: [{ medicineId: 21, quantity: 1, unitPrice: 100 }], discountTotal: 150 },
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.__fixtures.batches.find((b: any) => b.id === 31)!.quantity).toBe(10);
    expect(prisma.__fixtures.movements).toHaveLength(0);
  });

  it("rejects two lines for the same medicine instead of double-counting stock", async () => {
    const { service, prisma } = buildDb();

    await expect(
      service.create(
        {
          items: [
            { medicineId: 21, quantity: 1, unitPrice: 10 },
            { medicineId: 21, quantity: 1, unitPrice: 10 },
          ],
        },
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.__fixtures.batches.find((b: any) => b.id === 31)!.quantity).toBe(10);
  });

  it("refuses a named batch that is not the medicine's", async () => {
    const { service } = buildDb();

    await expect(
      service.create(
        { items: [{ medicineId: 21, quantity: 1, unitPrice: 10, inventoryBatchId: 32 }] },
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("OfflineSalesService.void", () => {
  it("returns the units to the exact batch and refuses a second void", async () => {
    const { service, prisma } = buildDb();
    const sale = await service.create(
      { items: [{ medicineId: 21, quantity: 4, unitPrice: 85.5 }] },
      actor,
    );

    const result = await service.void(sale.id, { id: 4, email: "admin@test" }, "mis-key");
    expect(result.restored).toBe(4);
    expect(prisma.__fixtures.batches.find((b: any) => b.id === 31)!.quantity).toBe(10);

    const restore = prisma.__fixtures.movements.find(
      (m: any) => m.referenceNumber === `${sale.referenceNumber}-VOID`,
    );
    expect(restore).toMatchObject({ type: "INWARD", source: "OFFLINE_SALE_VOID", delta: 4 });

    await expect(
      service.void(sale.id, { id: 4, email: "admin@test" }, "again"),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
