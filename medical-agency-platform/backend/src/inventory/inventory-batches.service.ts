import { Injectable, NotFoundException, ConflictException, BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { Decimal } from "@prisma/client/runtime/library";
import { PrismaService } from "../prisma/prisma.service";
import { CreateInventoryBatchDto } from "./dto/create-inventory-batch.dto";
import { UpdateInventoryBatchDto } from "./dto/update-inventory-batch.dto";
import { QueryInventoryBatchesDto } from "./dto/query-inventory-batches.dto";

/**
 * Shop Catalog projection joined onto inventory batch reads.
 *
 * Resolved through InventoryBatch.medicineId → ShopMedicine.medicineId
 * (unique), so each batch shows whether its medicine is Active / Inactive /
 * Not Added in the Shop Catalog, plus the shop's customer-facing price when
 * a shop entry exists.
 *
 * PRICE BOUNDARY: `sellingPrice` here is ShopMedicine.sellingPrice — the
 * CUSTOMER catalog price. It is deliberately kept distinct from
 * InventoryBatch.sellingPrice (batch economics) and Master Medicine.mrp
 * (reference). No synchronization between these is performed anywhere.
 */
const SHOP_MEDICINE_PROJECTION = {
  select: {
    id: true,
    sellingPrice: true,
    discountPercent: true,
    isActive: true,
  },
} as const;

/**
 * Same server-side final-price math as the Shop Catalog module
 * (sellingPrice × (1 − discount/100)). Duplicated as a tiny local helper
 * rather than exported across module boundaries — the authoritative
 * computation lives in shop-catalog.service.ts.
 */
function computeShopFinalPrice(
  sellingPrice: Decimal,
  discountPercent: Decimal | null,
): string {
  if (!discountPercent || discountPercent.isZero()) {
    return sellingPrice.toFixed(2);
  }
  const discount = sellingPrice.mul(discountPercent).div(100);
  return sellingPrice.sub(discount).toFixed(2);
}

/** Shape of the ShopMedicine fields included via SHOP_MEDICINE_PROJECTION. */
type ShopMedicineProjection = {
  id: number;
  sellingPrice: Decimal;
  discountPercent: Decimal | null;
  isActive: boolean;
} | null;

/** Flatten the raw ShopMedicine projection into the API's shopCatalog shape. */
function formatShopCatalog(shopMedicine: ShopMedicineProjection) {
  if (!shopMedicine) return null; // Not Added to the Shop Catalog
  return {
    shopMedicineId: shopMedicine.id,
    sellingPrice: shopMedicine.sellingPrice.toFixed(2),
    discountPercent: shopMedicine.discountPercent
      ? shopMedicine.discountPercent.toFixed(2)
      : null,
    finalPrice: computeShopFinalPrice(shopMedicine.sellingPrice, shopMedicine.discountPercent),
    status: (shopMedicine.isActive ? "ACTIVE" : "INACTIVE") as "ACTIVE" | "INACTIVE",
  };
}

@Injectable()
export class InventoryBatchesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryInventoryBatchesDto) {
    const { page = 1, pageSize = 20, medicineId, supplierId, batchNumber, expiryDate } = query;

    const where: Prisma.InventoryBatchWhereInput = {
      ...(medicineId && { medicineId }),
      ...(supplierId && { supplierId }),
      ...(batchNumber && { batchNumber: { contains: batchNumber, mode: Prisma.QueryMode.insensitive } }),
      ...(expiryDate && { expiryDate: new Date(expiryDate) }),
    };

    const [data, total] = await Promise.all([
      this.prisma.inventoryBatch.findMany({
        where,
        include: {
          // Shop Catalog awareness via Medicine's unique shopMedicine
          // relation (InventoryBatch.medicineId → Medicine → ShopMedicine)
          // — read-only join; never written to by inventory operations.
          medicine: { include: { manufacturer: true, shopMedicine: SHOP_MEDICINE_PROJECTION } },
          supplier: true,
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.inventoryBatch.count({ where }),
    ]);

    return {
      data: data.map((batch) => {
        const { shopMedicine, ...medicine } = batch.medicine;
        return {
          ...batch,
          medicine,
          // Flatten into an explicit shopCatalog sub-object so the API
          // shape is self-describing: null = Not Added. The raw nested
          // shopMedicine relation is stripped from the response.
          shopCatalog: formatShopCatalog(shopMedicine),
        };
      }),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async findOne(id: number) {
    const inventoryBatch = await this.prisma.inventoryBatch.findUnique({
      where: { id },
      include: {
        medicine: { include: { manufacturer: true, shopMedicine: SHOP_MEDICINE_PROJECTION } },
        supplier: true,
      },
    });

    if (!inventoryBatch) {
      throw new NotFoundException(`Inventory batch with id ${id} not found`);
    }

    const { shopMedicine, ...medicineInfo } = inventoryBatch.medicine;
    return {
      ...inventoryBatch,
      medicine: medicineInfo,
      shopCatalog: formatShopCatalog(shopMedicine),
    };
  }

  async create(dto: CreateInventoryBatchDto) {
    // Verify medicine exists
    const medicine = await this.prisma.medicine.findUnique({
      where: { id: dto.medicineId },
    });
    if (!medicine) {
      throw new BadRequestException(`Medicine with id ${dto.medicineId} does not exist`);
    }

    // Verify supplier exists if supplierId is provided
    if (dto.supplierId) {
      const supplier = await this.prisma.supplier.findUnique({
        where: { id: dto.supplierId },
      });
      if (!supplier) {
        throw new BadRequestException(`Supplier with id ${dto.supplierId} does not exist`);
      }
    }

    // Check for duplicate (medicineId, batchNumber) before creation
    const existingBatch = await this.prisma.inventoryBatch.findFirst({
      where: {
        medicineId: dto.medicineId,
        batchNumber: dto.batchNumber,
      },
    });

    if (existingBatch) {
      throw new ConflictException(
        `An inventory batch with medicineId ${dto.medicineId} and batchNumber ${dto.batchNumber} already exists`
      );
    }

    const created = await this.prisma.inventoryBatch.create({
      data: {
        ...dto,
        expiryDate: new Date(dto.expiryDate),
      },
      include: {
        medicine: { include: { manufacturer: true, shopMedicine: SHOP_MEDICINE_PROJECTION } },
        supplier: true,
      },
    });

    const { shopMedicine, ...medicineInfo } = created.medicine;
    return {
      ...created,
      medicine: medicineInfo,
      shopCatalog: formatShopCatalog(shopMedicine),
    };
  }

  async update(id: number, dto: UpdateInventoryBatchDto) {
    await this.findOne(id); // 404s if missing

    const updateData: Prisma.InventoryBatchUpdateInput = { ...dto };
    if (dto.expiryDate) {
      updateData.expiryDate = new Date(dto.expiryDate);
    }

    return this.prisma.inventoryBatch.update({
      where: { id },
      data: updateData,
      include: {
        medicine: { include: { manufacturer: true } },
        supplier: true,
      },
    });
  }

  async remove(id: number) {
    await this.findOne(id); // 404s if missing
    await this.prisma.inventoryBatch.delete({ where: { id } });
    return { id, deleted: true };
  }
}
