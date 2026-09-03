import { Injectable, NotFoundException, ConflictException, BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CreateInventoryBatchDto } from "./dto/create-inventory-batch.dto";
import { UpdateInventoryBatchDto } from "./dto/update-inventory-batch.dto";
import { QueryInventoryBatchesDto } from "./dto/query-inventory-batches.dto";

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
          medicine: { include: { manufacturer: true } },
          supplier: true,
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.inventoryBatch.count({ where }),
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
    const inventoryBatch = await this.prisma.inventoryBatch.findUnique({
      where: { id },
      include: {
        medicine: { include: { manufacturer: true } },
        supplier: true,
      },
    });

    if (!inventoryBatch) {
      throw new NotFoundException(`Inventory batch with id ${id} not found`);
    }

    return inventoryBatch;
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

    return this.prisma.inventoryBatch.create({
      data: {
        ...dto,
        expiryDate: new Date(dto.expiryDate),
      },
      include: {
        medicine: { include: { manufacturer: true } },
        supplier: true,
      },
    });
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
