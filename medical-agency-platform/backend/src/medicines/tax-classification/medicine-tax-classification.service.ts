import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { MedicineTaxClassification } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { UpdateMedicineTaxClassificationDto } from "./dto/update-medicine-tax-classification.dto";

/**
 * Medicine Tax Classification — Phase 5.4 HSN/GST classification foundation.
 *
 * Separate 1:1 table on the MASTER medicine. ShopMedicine (selling
 * configuration) is deliberately NOT involved — HSN/GST classification
 * belongs to the underlying medicine/SKU.
 *
 * SAFETY GUARANTEES (this phase):
 *   - NO AUTO-ASSIGNMENT: no HSN and no GST rate is ever derived, guessed, or
 *     injected here. Read never persists (GET returns null until STAFF/ADMIN
 *     saves), and write upserts EXACTLY the supplied fields — so the table
 *     stays empty until authoritative client/CA data is entered.
 *   - OWNERSHIP: the medicine is addressed only by the route :id; the DTO
 *     rejects any `medicineId`, pricing, inventory, payment, or order key.
 *   - PATCH SEMANTICS: only supplied fields are written; null clears a field;
 *     an empty payload is rejected 400.
 *   - this service touches ONLY medicine_tax_classifications (write) and
 *     medicines (read-only existence check) — it never reads or writes
 *     shop_medicines, inventory, orders, payments, carts, or refunds.
 */
@Injectable()
export class MedicineTaxClassificationService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMedicineExists(medicineId: number): Promise<void> {
    const medicine = await this.prisma.medicine.findUnique({
      where: { id: medicineId },
      select: { id: true },
    });
    if (!medicine) {
      throw new NotFoundException(`Medicine ${medicineId} not found`);
    }
  }

  /**
   * GET /api/medicines/:id/tax-classification — read the classification.
   *
   * Returns null (UNKNOWN/PENDING) when the medicine has no saved
   * classification; a read NEVER materializes or seeds a row.
   */
  async find(medicineId: number): Promise<MedicineTaxClassification | null> {
    await this.assertMedicineExists(medicineId);
    return this.prisma.medicineTaxClassification.findUnique({
      where: { medicineId },
    });
  }

  /**
   * PATCH /api/medicines/:id/tax-classification — upsert the classification
   * with exactly the supplied fields. Creates the row on first save with
   * NOTHING beyond the supplied fields + the :id medicine — no invented HSN
   * or GST rate, ever. taxability defaults to PENDING in the DB when absent.
   */
  async update(
    medicineId: number,
    values: UpdateMedicineTaxClassificationDto,
  ): Promise<MedicineTaxClassification> {
    await this.assertMedicineExists(medicineId);

    const data: Record<string, unknown> = {};
    for (const key of Object.keys(values)) {
      const value = (values as Record<string, unknown>)[key];
      if (value !== undefined) {
        data[key] = value;
      }
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException("Provide at least one field to update");
    }

    return this.prisma.medicineTaxClassification.upsert({
      where: { medicineId },
      create: { medicineId, ...data },
      update: data,
    });
  }
}