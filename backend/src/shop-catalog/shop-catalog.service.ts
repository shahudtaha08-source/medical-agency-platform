import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { Decimal } from "@prisma/client/runtime/library";
import { PrismaService } from "../prisma/prisma.service";
import { CreateShopMedicineDto } from "./dto/create-shop-medicine.dto";
import { UpdateShopMedicineDto } from "./dto/update-shop-medicine.dto";
import { QueryShopMedicinesDto } from "./dto/query-shop-medicines.dto";
import { QueryCustomerCatalogDto } from "./dto/query-customer-catalog.dto";

/**
 * Fields from the joined Medicine record that are safe and useful for
 * STAFF/ADMIN management responses. Master MRP is included here because
 * staff need it for reference when pricing the shop entry.
 *
 * IMPORTANT: This service is NOT the customer-facing catalog.
 * Customer-facing queries will be a separate, restricted surface in a
 * future phase — they will NOT include mrp.
 */
const MEDICINE_SELECT = {
  id: true,
  name: true,
  mrp: true,
  packSizeRaw: true,
  packForm: true,
  isDiscontinued: true,
  priceOnRequest: true,
  manufacturer: {
    select: { id: true, name: true },
  },
} satisfies Prisma.MedicineSelect;

/**
 * Fields from the joined Medicine record that are SAFE to show to customers.
 * This is the customer-facing surface of the Shop Catalog:
 *   - mrp is NEVER selected (customer price comes only from ShopMedicine).
 *   - No discontinued/price-on-request master-catalog flags.
 *   - Manufacturer name only (public brand info, no internal ids beyond
 *     the master medicine id needed for a later alternatives phase).
 */
const CUSTOMER_MEDICINE_SELECT = {
  id: true,
  name: true,
  packSizeRaw: true,
  manufacturer: {
    select: { name: true },
  },
} satisfies Prisma.MedicineSelect;

/** Shape of a ShopMedicine row as returned by our Prisma queries with the select above. */
type ShopMedicineWithMedicine = {
  id: number;
  medicineId: number;
  sellingPrice: Decimal;
  discountPercent: Decimal | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  medicine: {
    id: number;
    name: string;
    mrp: Decimal;
    packSizeRaw: string;
    packForm: string | null;
    isDiscontinued: boolean;
    priceOnRequest: boolean;
    manufacturer: { id: number; name: string };
  };
};

/** Stock status derived from InventoryBatch — never stored on ShopMedicine. */
export type StockStatus = "IN_STOCK" | "OUT_OF_STOCK";

// finalPrice formula lives in ONE place (see pricing.ts) and is shared with
// the cart module — the cart must price items exactly as the catalog does.
import { computeFinalPrice } from "./pricing";

/** Shape a raw ShopMedicine DB row into a clean response object. */
function formatEntry(entry: ShopMedicineWithMedicine) {
  const finalPrice = computeFinalPrice(entry.sellingPrice, entry.discountPercent);
  return {
    id: entry.id,
    medicineId: entry.medicineId,
    medicine: entry.medicine,
    sellingPrice: entry.sellingPrice.toFixed(2),
    discountPercent: entry.discountPercent ? entry.discountPercent.toFixed(2) : null,
    finalPrice,
    isActive: entry.isActive,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

@Injectable()
export class ShopCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryShopMedicinesDto) {
    const { page, pageSize, isActive, search, medicineId } = query;

    const where: Prisma.ShopMedicineWhereInput = {
      ...(isActive !== undefined && { isActive }),
      ...(medicineId !== undefined && { medicineId }),
      ...(search && {
        medicine: {
          name: { contains: search, mode: Prisma.QueryMode.insensitive },
        },
      }),
    };

    const [rows, total] = await Promise.all([
      this.prisma.shopMedicine.findMany({
        where,
        include: {
          medicine: {
            select: MEDICINE_SELECT,
          },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.shopMedicine.count({ where }),
    ]);

    return {
      data: rows.map((row) => formatEntry(row as ShopMedicineWithMedicine)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async findOne(id: number) {
    const entry = await this.prisma.shopMedicine.findUnique({
      where: { id },
      include: {
        medicine: {
          select: MEDICINE_SELECT,
        },
      },
    });

    if (!entry) {
      throw new NotFoundException(`Shop catalog entry with id ${id} not found`);
    }

    return formatEntry(entry as ShopMedicineWithMedicine);
  }

  async create(dto: CreateShopMedicineDto) {
    // 1. Verify the Master Medicine exists — never trust a bare FK insert.
    const medicine = await this.prisma.medicine.findUnique({
      where: { id: dto.medicineId },
      select: { id: true, name: true },
    });
    if (!medicine) {
      throw new BadRequestException(
        `Master Medicine with id ${dto.medicineId} does not exist`,
      );
    }

    // 2. Enforce uniqueness — reject duplicate before hitting the DB constraint
    //    so we return a clear 409 rather than a raw Prisma P2002 error.
    const existing = await this.prisma.shopMedicine.findUnique({
      where: { medicineId: dto.medicineId },
    });
    if (existing) {
      throw new ConflictException(
        `Master Medicine "${medicine.name}" (id ${dto.medicineId}) is already in the Shop Catalog (shop entry id: ${existing.id})`,
      );
    }

    const created = await this.prisma.shopMedicine.create({
      data: {
        medicineId: dto.medicineId,
        sellingPrice: dto.sellingPrice,
        // Store null explicitly when not provided — avoids 0 vs null ambiguity.
        discountPercent: dto.discountPercent ?? null,
        isActive: true,
      },
      include: {
        medicine: {
          select: MEDICINE_SELECT,
        },
      },
    });

    return formatEntry(created as ShopMedicineWithMedicine);
  }

  async update(id: number, dto: UpdateShopMedicineDto) {
    // Confirm entry exists first — gives a clean 404.
    await this.findOne(id);

    // Build the update payload — only include fields that were actually sent.
    // Explicitly handles discountPercent: null to allow removing a discount.
    const data: Prisma.ShopMedicineUpdateInput = {};

    if (dto.sellingPrice !== undefined) {
      data.sellingPrice = dto.sellingPrice;
    }
    if (dto.discountPercent !== undefined) {
      // null means "remove discount", a number means "set discount"
      data.discountPercent = dto.discountPercent;
    }
    if (dto.isActive !== undefined) {
      data.isActive = dto.isActive;
    }

    const updated = await this.prisma.shopMedicine.update({
      where: { id },
      data,
      include: {
        medicine: {
          select: MEDICINE_SELECT,
        },
      },
    });

    return formatEntry(updated as ShopMedicineWithMedicine);
  }

  /**
   * Customer-facing read of the Shop Catalog.
   *
   * Query contract (this is the security boundary, not the controller):
   *   - Source of truth is ShopMedicine — a Master Medicine with no shop
   *     entry, or with isActive = false, can NEVER appear here.
   *   - Only the customer-safe projection is returned: no Medicine.mrp,
   *     no purchase prices, no supplier data, no raw inventory rows.
   *   - Stock is DERIVED per page from the authoritative InventoryBatch
   *     rows: SUM(quantity) > 0 → IN_STOCK, else OUT_OF_STOCK. A shop
   *     entry with no batches at all is OUT_OF_STOCK. Nothing here ever
   *     writes to InventoryBatch or StockMovement.
   *   - finalPrice is computed server-side from sellingPrice and
   *     discountPercent. Medicine.mrp is never read for pricing.
   *
   * Out-of-stock entries stay visible (with their status) — hiding them
   * would make the catalog flicker as batches change; customers see the
   * status instead.
   */
  async findCustomerCatalog(query: QueryCustomerCatalogDto) {
    const { page, pageSize, search } = query;

    // isActive = true is hard-coded — the customer catalog has no parameter
    // that can ever relax this filter.
    const where: Prisma.ShopMedicineWhereInput = {
      isActive: true,
      ...(search && {
        medicine: {
          name: { contains: search, mode: Prisma.QueryMode.insensitive },
        },
      }),
    };

    const [rows, total] = await Promise.all([
      this.prisma.shopMedicine.findMany({
        where,
        include: {
          medicine: {
            select: CUSTOMER_MEDICINE_SELECT,
          },
        },
        // Alphabetical by medicine name — the natural browsing order for
        // customers (the staff management list is ordered by recency).
        orderBy: { medicine: { name: "asc" } },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.shopMedicine.count({ where }),
    ]);

    // One aggregate query for the whole page (no N+1): summed batch
    // quantity per master medicine id. Batches with no rows simply don't
    // appear in the result and are treated as 0.
    //
    // This deliberately mirrors the cart's and the allocator's definition of
    // "available" — summed InventoryBatch.quantity. The catalogue must not
    // report a different figure than the one the sale path will honour.
    const medicineIds = rows.map((row) => row.medicineId);
    const stockRows =
      medicineIds.length > 0
        ? await this.prisma.inventoryBatch.groupBy({
            by: ["medicineId"],
            _sum: { quantity: true },
            where: { medicineId: { in: medicineIds } },
          })
        : [];
    const stockByMedicineId = new Map(
      stockRows.map((row) => [row.medicineId, row._sum.quantity ?? 0]),
    );

    return {
      data: rows.map((row) => {
        // The live, sellable figure. Customers asked to see exactly how many
        // units they can buy, so `availableQuantity` is returned alongside the
        // coarse status. Both are DERIVED from InventoryBatch on every read —
        // there is no cached availability to go stale, and it is the same pool
        // the counter sells from.
        const availableQuantity = Math.max(0, stockByMedicineId.get(row.medicineId) ?? 0);
        return {
          // Shop entry id — the id customers reference.
          id: row.id,
          // Master medicine id — kept for a later alternatives phase.
          medicineId: row.medicineId,
          name: row.medicine.name,
          manufacturer: row.medicine.manufacturer.name,
          packSize: row.medicine.packSizeRaw,
          sellingPrice: row.sellingPrice.toFixed(2),
          discountPercent: row.discountPercent
            ? row.discountPercent.toFixed(2)
            : null,
          finalPrice: computeFinalPrice(row.sellingPrice, row.discountPercent),
          availableQuantity,
          stockStatus: (availableQuantity > 0
            ? "IN_STOCK"
            : "OUT_OF_STOCK") as StockStatus,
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
}
