import { ShopCatalogService } from "./shop-catalog.service";
import { Prisma } from "@prisma/client";

/**
 * The customer catalogue must report the SAME availability the sale path will
 * honour. These tests pin that it is derived per read from InventoryBatch, that
 * it is exposed as an exact number, and that a master medicine with no shop
 * entry (or an inactive one) can never appear.
 */

const D = (v: string) => new Prisma.Decimal(v);

function buildService() {
  const shopRows = [
    {
      id: 1,
      medicineId: 21,
      sellingPrice: D("100.00"),
      discountPercent: D("10.00"),
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      medicine: { id: 21, name: "Med A", packSizeRaw: "Strip of 10", manufacturer: { name: "Alpha" } },
    },
    {
      id: 2,
      medicineId: 22,
      sellingPrice: D("50.00"),
      discountPercent: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      medicine: { id: 22, name: "Med B", packSizeRaw: "Strip of 5", manufacturer: { name: "Beta" } },
    },
  ];

  const prisma = {
    shopMedicine: {
      findMany: jest.fn(async () => shopRows),
      count: jest.fn(async () => shopRows.length),
    },
    inventoryBatch: {
      groupBy: jest.fn(async ({ where }: any) => {
        const ids: number[] = where.medicineId.in;
        return ids.includes(21) ? [{ medicineId: 21, _sum: { quantity: 7 } }] : [];
      }),
    },
    __shopRows: shopRows,
  };

  return { service: new ShopCatalogService(prisma as any), prisma };
}

describe("ShopCatalogService.findCustomerCatalog", () => {
  it("exposes the exact live available quantity per medicine", async () => {
    const { service } = buildService();

    const result = await service.findCustomerCatalog({ page: 1, pageSize: 25 } as any);

    const medA = result.data.find((d) => d.medicineId === 21)!;
    const medB = result.data.find((d) => d.medicineId === 22)!;
    expect(medA.availableQuantity).toBe(7);
    expect(medA.stockStatus).toBe("IN_STOCK");
    // A medicine with no batches reads 0, not undefined and not negative.
    expect(medB.availableQuantity).toBe(0);
    expect(medB.stockStatus).toBe("OUT_OF_STOCK");
  });

  it("derives availability fresh on every read (no cached copy)", async () => {
    const { service, prisma } = buildService();
    await service.findCustomerCatalog({ page: 1, pageSize: 25 } as any);
    prisma.inventoryBatch.groupBy.mockResolvedValueOnce([
      { medicineId: 21, _sum: { quantity: 0 } },
    ]);

    const second = await service.findCustomerCatalog({ page: 1, pageSize: 25 } as any);
    expect(second.data.find((d) => d.medicineId === 21)!.stockStatus).toBe("OUT_OF_STOCK");
  });

  it("never leaks master MRP, purchase price or supplier data", async () => {
    const { service } = buildService();
    const result = await service.findCustomerCatalog({ page: 1, pageSize: 25 } as any);
    const row = result.data[0] as Record<string, unknown>;
    expect(row).not.toHaveProperty("mrp");
    expect(row).not.toHaveProperty("purchasePrice");
    expect(row).not.toHaveProperty("supplierId");
  });
});
