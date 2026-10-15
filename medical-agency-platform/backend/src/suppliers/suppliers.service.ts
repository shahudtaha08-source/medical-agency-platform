import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { CreateSupplierDto } from "./dto/create-supplier.dto";
import { UpdateSupplierDto } from "./dto/update-supplier.dto";
import { QuerySuppliersDto } from "./dto/query-suppliers.dto";

/**
 * Staff may pick a supplier when keying a bill, and the staff receipt screens
 * disambiguate two suppliers by their GSTIN — so GSTIN stays visible to staff.
 *
 * The supplier's CONTACT person, phone, email and postal address are ADMIN-only
 * (they are personal and commercial contact data, not something a cashier needs
 * to raise a receipt). They are nulled out of the response rather than hidden
 * behind a second endpoint, so there is exactly one supplier API and it can
 * never be called in a way that leaks them.
 */
const SUPPLIER_CONTACT_FIELDS = [
  "contactPerson",
  "phone",
  "email",
  "address",
] as const;

/** Shape a supplier row for the requesting role. */
function projectSupplier<T extends { gstin: string | null } & Record<string, any>>(
  supplier: T,
  role: Role,
): T | Omit<T, (typeof SUPPLIER_CONTACT_FIELDS)[number]> {
  if (role === Role.ADMIN) return supplier;
  const redacted: Record<string, any> = { ...supplier };
  for (const field of SUPPLIER_CONTACT_FIELDS) {
    redacted[field] = null;
  }
  return redacted as any;
}

@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QuerySuppliersDto, actor: AuthenticatedUser) {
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
      data: data.map((supplier) => projectSupplier(supplier, actor.role)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  async findOne(id: number, actor: AuthenticatedUser) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id },
      include: {
        _count: { select: { inventoryBatches: true } },
      },
    });
    if (!supplier) {
      throw new NotFoundException(`Supplier with id ${id} not found`);
    }
    return projectSupplier(supplier, actor.role);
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

  async update(id: number, dto: UpdateSupplierDto, actor: AuthenticatedUser) {
    await this.findOne(id, actor); // 404 if missing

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
    }).then((supplier) => projectSupplier(supplier, actor.role));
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
  async remove(id: number, actor: AuthenticatedUser) {
    const supplier = (await this.findOne(id, actor)) as { _count: { inventoryBatches: number } }; // 404 if missing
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
