import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CreateSupplierDto } from "./dto/create-supplier.dto";
import { UpdateSupplierDto } from "./dto/update-supplier.dto";
import { QuerySuppliersDto } from "./dto/query-suppliers.dto";

@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QuerySuppliersDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    const where: Prisma.SupplierWhereInput = query.search
      ? { name: { contains: query.search, mode: Prisma.QueryMode.insensitive } }
      : {};

    const [data, total] = await Promise.all([
      this.prisma.supplier.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: { inventoryBatches: true } },
        },
      }),
      this.prisma.supplier.count({ where }),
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

  async findOne(id: number) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id },
      include: {
        _count: { select: { inventoryBatches: true } },
      },
    });
    if (!supplier) {
      throw new NotFoundException(`Supplier with id ${id} not found`);
    }
    return supplier;
  }

  async create(dto: CreateSupplierDto) {
    const existing = await this.prisma.supplier.findUnique({
      where: { name: dto.name },
    });
    if (existing) {
      throw new ConflictException(
        `A supplier named "${dto.name}" already exists (id: ${existing.id})`,
      );
    }
    return this.prisma.supplier.create({
      data: { name: dto.name },
      include: {
        _count: { select: { inventoryBatches: true } },
      },
    });
  }

  async update(id: number, dto: UpdateSupplierDto) {
    await this.findOne(id); // 404 if missing

    if (dto.name !== undefined) {
      const conflict = await this.prisma.supplier.findFirst({
        where: { name: dto.name, id: { not: id } },
      });
      if (conflict) {
        throw new ConflictException(
          `A different supplier named "${dto.name}" already exists (id: ${conflict.id})`,
        );
      }
    }

    return this.prisma.supplier.update({
      where: { id },
      data: { name: dto.name },
      include: {
        _count: { select: { inventoryBatches: true } },
      },
    });
  }

  /**
   * Delete a supplier.
   *
   * The Prisma schema defines InventoryBatch.supplier with onDelete: SetNull,
   * so deleting a supplier automatically nullifies supplierId on any linked
   * batches — the batches themselves are NOT deleted.
   *
   * We surface the batch count in the response so the caller knows how many
   * batches were de-linked, providing transparency without blocking deletion.
   */
  async remove(id: number) {
    const supplier = await this.findOne(id); // 404 if missing
    const batchCount = supplier._count.inventoryBatches;

    await this.prisma.supplier.delete({ where: { id } });

    return {
      id,
      deleted: true,
      delinkedBatches: batchCount,
      message:
        batchCount > 0
          ? `Supplier deleted. ${batchCount} inventory batch${batchCount === 1 ? "" : "es"} had their supplier reference cleared (not deleted).`
          : "Supplier deleted.",
    };
  }
}
