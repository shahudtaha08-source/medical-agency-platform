import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { Decimal } from "@prisma/client/runtime/library";
import { PrismaService } from "../prisma/prisma.service";
import { QueryMedicinesDto } from "./dto/query-medicines.dto";
import { CreateMedicineDto } from "./dto/create-medicine.dto";
import { UpdateMedicineDto } from "./dto/update-medicine.dto";

@Injectable()
export class MedicinesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryMedicinesDto) {
    const { page, pageSize, search, manufacturerId, manufacturer, packForm, composition, discontinued, sortBy, sortOrder } =
      query;

    const where: Prisma.MedicineWhereInput = {
      ...(search && {
        name: { contains: search, mode: Prisma.QueryMode.insensitive },
      }),
      ...(manufacturerId && { manufacturerId }),
      ...(manufacturer && {
        manufacturer: { name: { contains: manufacturer, mode: Prisma.QueryMode.insensitive } },
      }),
      ...(packForm && { packForm }),
      ...(composition && {
        OR: [
          { composition1: { contains: composition, mode: Prisma.QueryMode.insensitive } },
          { composition2: { contains: composition, mode: Prisma.QueryMode.insensitive } },
        ],
      }),
      ...(discontinued !== undefined && { isDiscontinued: discontinued }),
    };

    const [data, total] = await Promise.all([
      this.prisma.medicine.findMany({
        where,
        include: { manufacturer: true }, // single JOIN query — not per-row lookups, avoids N+1
        orderBy: { [sortBy]: sortOrder },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.medicine.count({ where }),
    ]);

    return {
      data,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  /** Powers the manufacturer + pack-form filter dropdowns on the frontend. */
  async getFilterOptions() {
    const [manufacturers, packForms] = await Promise.all([
      this.prisma.manufacturer.findMany({
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      this.prisma.medicine.findMany({
        where: { packForm: { not: null } },
        distinct: ["packForm"],
        select: { packForm: true },
        orderBy: { packForm: "asc" },
      }),
    ]);

    return {
      manufacturers,
      packForms: packForms.map((p: { packForm: string | null }) => p.packForm).filter(Boolean),
    };
  }

  async findOne(id: number) {
    const medicine = await this.prisma.medicine.findUnique({
      where: { id },
      include: { manufacturer: true },
    });
    if (!medicine) {
      throw new NotFoundException(`Medicine with id ${id} not found`);
    }
    return medicine;
  }

  async create(dto: CreateMedicineDto) {
    return this.prisma.medicine.create({
      data: dto,
      include: { manufacturer: true },
    });
  }

  async update(id: number, dto: UpdateMedicineDto) {
    await this.findOne(id); // 404s if missing
    return this.prisma.medicine.update({
      where: { id },
      data: dto,
      include: { manufacturer: true },
    });
  }

  async remove(id: number) {
    await this.findOne(id); // 404s if missing
    await this.prisma.medicine.delete({ where: { id } });
    return { id, deleted: true };
  }

  /**
   * Alternative medicines: same active ingredient + strength, DIFFERENT
   * manufacturer. Matches on the structured (ingredientName, strengthValue,
   * strengthUnit) fields only — never on name similarity — so this never
   * returns a "similar sounding" medicine as if it were a verified
   * pharmacological equivalent. Medicines whose composition couldn't be
   * reliably parsed (compositionParsed = false) are excluded entirely
   * rather than guessed at.
   */
  async findAlternatives(id: number, page: number, pageSize: number) {
    const medicine = await this.findOne(id);

    if (!medicine.compositionParsed || !medicine.ingredientName || medicine.strengthValue === null) {
      return {
        data: [],
        meta: { page, pageSize, total: 0, totalPages: 1 },
        note: "This medicine's composition could not be reliably parsed, so alternatives cannot be determined.",
      };
    }

    const where: Prisma.MedicineWhereInput = {
      id: { not: id },
      manufacturerId: { not: medicine.manufacturerId },
      ingredientName: medicine.ingredientName,
      strengthValue: medicine.strengthValue,
      strengthUnit: medicine.strengthUnit,
    };

    const [data, total] = await Promise.all([
      this.prisma.medicine.findMany({
        where,
        include: { manufacturer: true },
        orderBy: { name: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.medicine.count({ where }),
    ]);

    return {
      data,
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }

  /**
   * Same-company variants: SAME manufacturer, same conservatively-derived
   * product family (see product-family-parser.ts), different strength/
   * form/pack. `productFamily = null` means the name couldn't be reliably
   * truncated into a family — those medicines return no variants rather
   * than being grouped by guesswork.
   */
  async findVariants(id: number, page: number, pageSize: number) {
    const medicine = await this.findOne(id);

    if (!medicine.productFamily) {
      return {
        data: [],
        meta: { page, pageSize, total: 0, totalPages: 1 },
        note: "A product family could not be reliably derived from this medicine's name, so variants cannot be determined.",
      };
    }

    const where: Prisma.MedicineWhereInput = {
      id: { not: id },
      manufacturerId: medicine.manufacturerId,
      productFamily: medicine.productFamily,
    };

    const [rows, total] = await Promise.all([
      this.prisma.medicine.findMany({
        where,
        include: { manufacturer: true },
        orderBy: { name: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.medicine.count({ where }),
    ]);

    const data = rows.map((variant: Prisma.MedicineGetPayload<{ include: { manufacturer: true } }>) => ({
      ...variant,
      variantReason: this.describeVariantReason(medicine, variant),
    }));

    return {
      data,
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }

  private describeVariantReason(
    base: { packForm: string | null; strengthValue: Decimal | null; packSizeRaw: string },
    variant: { packForm: string | null; strengthValue: Decimal | null; packSizeRaw: string },
  ): string[] {
    const reasons: string[] = [];
    if (variant.packForm !== base.packForm) reasons.push("different dosage form");
    if (String(variant.strengthValue) !== String(base.strengthValue)) reasons.push("different strength");
    if (variant.packSizeRaw !== base.packSizeRaw) reasons.push("different pack size");
    return reasons.length > 0 ? reasons : ["same product family"];
  }
}
