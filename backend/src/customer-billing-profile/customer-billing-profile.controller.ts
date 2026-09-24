import { Body, Controller, Get, Patch, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { CustomerBillingProfileService } from "./customer-billing-profile.service";
import { UpdateCustomerBillingProfileDto } from "./dto/update-customer-billing-profile.dto";

/**
 * Customer Billing Profile API (Phase 5.3 — customer billing foundation).
 *
 *   GET   /api/customer/billing-profile   → CUSTOMER only, own data
 *   PATCH /api/customer/billing-profile   → CUSTOMER only, own data
 *
 * OWNERSHIP BY DESIGN:
 *   - CUSTOMER-only via @Roles(Customer). STAFF/ADMIN get 403 (no staff
 *     cross-customer view exists in this phase), unauthenticated → 401.
 *   - The userId is ALWAYS derived from the JWT via @CurrentUser(); the
 *     route has no userId path/query/body parameter at all, so a customer
 *     cannot address another customer's profile — the DTO rejects an
 *     attempted `userId` as an unknown field (400) under the global
 *     ValidationPipe.
 *
 * NO tax calculation, no invoice generation, no snapshotting onto Order —
 * this is data capture only. GSTIN/business details are optional.
 */
@ApiTags("customer-billing-profile")
@Controller("customer/billing-profile")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class CustomerBillingProfileController {
  constructor(private readonly billingProfileService: CustomerBillingProfileService) {}

  /**
   * GET /api/customer/billing-profile — read the caller's OWN billing data.
   */
  @Get()
  @Roles(Role.CUSTOMER)
  @ApiOperation({
    summary: "Read the authenticated customer's own billing profile",
    description:
      "Returns the caller's persisted billing profile (null if never saved) plus the read-only " +
      "account identity. Nothing is seeded or materialized by a read.",
  })
  @ApiResponse({ status: 200, description: "The caller's billing profile + account identity" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Billing is customer-only (STAFF/ADMIN are rejected)" })
  find(@CurrentUser() user: AuthenticatedUser) {
    return this.billingProfileService.findForUser(user.id);
  }

  /**
   * PATCH /api/customer/billing-profile — update the caller's OWN billing data.
   */
  @Patch()
  @Roles(Role.CUSTOMER)
  @ApiOperation({
    summary: "Update the authenticated customer's own billing profile",
    description:
      "Applies exactly the supplied fields to the caller's profile (created on first save). " +
      "Absent fields unchanged, null clears a field, empty payload rejected 400. GSTIN/pincode/" +
      "stateCode/phone validated structurally only. GSTIN and business details are optional.",
  })
  @ApiResponse({ status: 200, description: "The updated billing profile" })
  @ApiResponse({ status: 400, description: "Malformed values, unknown field, or empty payload" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Billing is customer-only (STAFF/ADMIN are rejected)" })
  update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateCustomerBillingProfileDto) {
    return this.billingProfileService.updateForUser(user.id, dto);
  }
}