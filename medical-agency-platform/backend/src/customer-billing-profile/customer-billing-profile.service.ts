import { BadRequestException, Injectable } from "@nestjs/common";
import { CustomerBillingProfile } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { UpdateCustomerBillingProfileDto } from "./dto/update-customer-billing-profile.dto";

/**
 * Customer Billing Profile — Phase 5.3 billing foundation.
 *
 * Captures the authenticated customer's OWN billing information (1:1 with
 * User, keyed by the JWT-derived userId). Identity/credentials stay on User —
 * the billing profile is billing data only, never duplicate authentication.
 *
 * SAFETY GUARANTEES (this phase):
 *   - OWNERSHIP: no endpoint accepts a userId. The controller injects the
 *     authenticated user id from the JWT, so a customer can only ever reach
 *     their own row — there is no way to address another customer's profile.
 *   - NO FAKE DATA: this service never invents a value. Rows are created
 *     lazily by an upsert using EXACTLY the fields the customer submitted;
 *     nothing is seeded and absent fields are left NULL.
 *   - PATCH SEMANTICS: only supplied fields are written; null clears a
 *     field; an empty payload is rejected (400); any non-whitelisted key
 *     (including `userId`) is rejected 400 by the global ValidationPipe.
 *   - A structurally-valid GSTIN is stored as-is but NEVER treated as proof
 *     of registration/ownership (structural validation only).
 *   - this service touches ONLY customer_billing_profiles (write) and users
 *     (read-only identity for the composed GET) — it never reads or writes
 *     orders, payments, inventory, carts, refunds, or medicines.
 */
@Injectable()
export class CustomerBillingProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * GET /api/customer/billing-profile — the customer's own billing data.
   *
   * Returns the persisted billing profile (or null if never saved) alongside
   * the read-only account identity (real User values) so the UI can show the
   * caller's name/email/phone without persisting anything. Nothing is
   * materialized or seeded by a read.
   */
  async findForUser(userId: number): Promise<{
    account: { fullName: string; email: string; phone: string | null };
    profile: CustomerBillingProfile | null;
  }> {
    const [account, profile] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { fullName: true, email: true, phone: true },
      }),
      this.prisma.customerBillingProfile.findUnique({
        where: { userId },
      }),
    ]);

    return {
      account: {
        fullName: account?.fullName ?? "",
        email: account?.email ?? "",
        phone: account?.phone ?? null,
      },
      profile,
    };
  }

  /**
   * PATCH /api/customer/billing-profile — upsert the customer's own billing
   * profile with exactly the supplied fields. Absent fields are left as-is,
   * null clears a field, empty payload is rejected (400). The row is created
   * on first save with NOTHING beyond the supplied fields + the JWT-derived
   * userId — no invented GSTIN/businessName/address values, ever.
   */
  async updateForUser(
    userId: number,
    values: UpdateCustomerBillingProfileDto,
  ): Promise<CustomerBillingProfile> {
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

    return this.prisma.customerBillingProfile.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  }
}