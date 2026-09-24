import { Body, Controller, Get, Patch, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { BusinessProfileService } from "./business-profile.service";
import { UpdateBusinessProfileDto } from "./dto/update-business-profile.dto";

/**
 * Business / seller profile API (Phase 5.2 — GST & invoice foundation).
 *
 *   GET   /api/business-profile   → STAFF | ADMIN only
 *   PATCH /api/business-profile   → STAFF | ADMIN only
 *
 * Staff/Admin only, by design: customers must never see or edit the seller's
 * configuration. Unauthenticated requests are rejected 401 by JwtAuthGuard
 * BEFORE roles are read; a CUSTOMER (or any non-STAFF/ADMIN) is rejected 403
 * by RolesGuard. No public variant of this endpoint exists.
 *
 * The endpoint exposes configuration only — it never computes tax, never
 * generates invoices, never fabricates or derives client identifiers.
 */
@ApiTags("business-profile")
@Controller("business-profile")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class BusinessProfileController {
  constructor(private readonly businessProfileService: BusinessProfileService) {}

  /**
   * GET /api/business-profile — read the seller configuration.
   *
   * Returns the singleton profile. If the profile has never been written, the
   * PENDING placeholder (all client data null, statuses PENDING) is returned
   * — never fabricated identifiers, never assumed decisions.
   */
  @Get()
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Read the business / seller profile",
    description:
      "Returns the seller configuration. Unknown fields are null and statuses are PENDING until the " +
      "client provides real data — nothing is ever invented or assumed.",
  })
  @ApiResponse({ status: 200, description: "The business / seller profile" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF / ADMIN may read the seller configuration" })
  find() {
    return this.businessProfileService.find();
  }

  /**
   * PATCH /api/business-profile — update the seller configuration.
   *
   * Only the fields present in the request are written; null clears a field;
   * an empty payload is rejected 400. Structural validation only. No tax
   * calculation, no invoice generation, no writing to any other table.
   */
  @Patch()
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Update the business / seller profile",
    description:
      "Applies exactly the supplied fields. Absent fields are left unchanged; null clears a field " +
      "back to UNKNOWN; an empty payload is rejected (400). GSTIN/PAN/pincode/stateCode/phone are " +
      "validated structurally only — a valid format is never treated as proof of registration or ownership.",
  })
  @ApiResponse({ status: 200, description: "The updated business / seller profile" })
  @ApiResponse({ status: 400, description: "Malformed values, or an empty payload" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF / ADMIN may update the seller configuration" })
  update(@Body() dto: UpdateBusinessProfileDto) {
    return this.businessProfileService.update(dto);
  }
}