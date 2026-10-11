import { BadRequestException, Injectable } from "@nestjs/common";
import { BusinessProfile, GSTRegistrationStatus, InvoicePrintFormat, PricingTaxMode } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { UpdateBusinessProfileDto } from "./dto/update-business-profile.dto";

/**
 * Business / seller profile — Phase 5.2 GST & Invoice foundation.
 *
 * SINGLETON: the profile is a single row with fixed id = SINGLETON_PROFILE_ID,
 * materialized lazily on first access with PENDING defaults and every
 * client-supplied field NULL. This makes the UNKNOWN state explicit and means
 * the migration stays pure DDL (no seeded rows, no invented identifiers).
 *
 * SAFETY GUARANTEES (this phase):
 *   - read/write are the ONLY operations — no tax engine, no invoice
 *     snapshotting, no HSN/GST-rate logic, no pricing math.
 *   - a structurally-valid GSTIN/PAN is stored as-is but NEVER treated as
 *     proof of registration or ownership (validation is structural only).
 *   - the update never invents values: only fields present in the request are
 *     written, nulls clear a field, and an empty payload is rejected.
 *   - this module touches ONLY the business_profiles table — it never reads
 *     or writes medicines, inventory, orders, payments, carts, or refunds.
 */

const SINGLETON_PROFILE_ID = 1;

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | undefined)?.code === "P2002";
}

@Injectable()
export class BusinessProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * GET /api/business-profile — return the singleton profile, materializing
   * the PENDING placeholder row on first access if it does not exist yet.
   *
   * The placeholder carries NO client data: gstRegistrationStatus and
   * pricingTaxMode are PENDING, b2bEnabled / eInvoicingEnabled are null, and
   * every identity/contact field is null. Racing first-reads are resolved by
   * the primary-key constraint — the loser re-reads the winner's row.
   */
  async find(): Promise<BusinessProfile> {
    const existing = await this.prisma.businessProfile.findUnique({
      where: { id: SINGLETON_PROFILE_ID },
    });
    if (existing) {
      return existing;
    }

    try {
      return await this.prisma.businessProfile.create({
        data: this.pendingPlaceholderData(),
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        const winner = await this.prisma.businessProfile.findUnique({
          where: { id: SINGLETON_PROFILE_ID },
        });
        if (winner) {
          return winner;
        }
      }
      throw err;
    }
  }

  /**
   * PATCH /api/business-profile — apply exactly the fields present in the
   * request. Absent fields are left untouched, null values clear a field,
   * and a payload that sets nothing is rejected (400). No value is ever
   * derived, guessed, or defaulted client-side.
   */
  async update(values: UpdateBusinessProfileDto): Promise<BusinessProfile> {
    await this.find();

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

    return this.prisma.businessProfile.update({
      where: { id: SINGLETON_PROFILE_ID },
      data,
    });
  }

  /** The UNKNOWN/PENDING profile — all client data null, decisions PENDING. */
  private pendingPlaceholderData() {
    return {
      id: SINGLETON_PROFILE_ID,
      legalName: null,
      tradeName: null,
      gstin: null,
      pan: null,
      addressLine1: null,
      addressLine2: null,
      city: null,
      state: null,
      stateCode: null,
      pincode: null,
      phone: null,
      email: null,
      gstRegistrationStatus: GSTRegistrationStatus.PENDING,
      pricingTaxMode: PricingTaxMode.PENDING,
      b2bEnabled: null,
      eInvoicingEnabled: null,
      // A4 is the safe display default; it never affects a frozen document.
      invoicePrintFormat: InvoicePrintFormat.A4,
    };
  }
}