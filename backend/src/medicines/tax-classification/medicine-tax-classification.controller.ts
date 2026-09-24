import { Body, Controller, Get, Param, ParseIntPipe, Patch, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { MedicineTaxClassificationService } from "./medicine-tax-classification.service";
import { UpdateMedicineTaxClassificationDto } from "./dto/update-medicine-tax-classification.dto";

/**
 * Medicine Tax Classification API (Phase 5.4 — HSN/GST foundation).
 *
 *   GET   /api/medicines/:id/tax-classification   → STAFF | ADMIN only
 *   PATCH /api/medicines/:id/tax-classification   → STAFF | ADMIN only
 *
 * Part of the Staff/Admin medicine-management experience (a sub-resource of
 * /api/medicines) — NOT a public API. CUSTOMER → 403, unauthenticated → 401.
 * The medicine is addressed only by the route :id; the DTO rejects any
 * medicineId / pricing / inventory / payment / order key (400).
 *
 * Structural validation only: an HSN is stored as-is (4/6/8 digits) and is
 * NEVER treated as legally correct, and a GST rate within 0–100 is stored
 * as-is WITHOUT the system deciding the right rate. No auto-assignment, no
 * tax calculation.
 */
@ApiTags("medicines")
@Controller("medicines/:id/tax-classification")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class MedicineTaxClassificationController {
  constructor(
    private readonly taxClassificationService: MedicineTaxClassificationService,
  ) {}

  /**
   * GET /api/medicines/:id/tax-classification — read a medicine's
   * classification. Returns null (UNKNOWN/PENDING) until STAFF/ADMIN saves
   * authoritative data; a read never materializes a row.
   */
  @Get()
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Read a master medicine's HSN/GST classification",
    description:
      "STAFF/ADMIN only. Returns null until authoritative tax data is saved — nothing is " +
      "ever invented or auto-assigned.",
  })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 200, description: "The classification, or null when none saved yet" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "STAFF / ADMIN only" })
  @ApiResponse({ status: 404, description: "Medicine not found" })
  find(@Param("id", ParseIntPipe) id: number) {
    return this.taxClassificationService.find(id);
  }

  /**
   * PATCH /api/medicines/:id/tax-classification — STAFF/ADMIN update.
   *
   * Only the supplied fields are written; null clears a field; an empty
   * payload is rejected 400. Never changes the medicine's own identity or
   * any other subsystem.
   */
  @Patch()
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Update a master medicine's HSN/GST classification",
    description:
      "STAFF/ADMIN only. Applies exactly the supplied fields (null clears, empty payload 400). " +
      "HSN validated structurally only; GST rate validated for a reasonable shape only — the " +
      "system never decides the correct rate. No medicineId / pricing / inventory / payment / " +
      "order keys are accepted (400).",
  })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 200, description: "The updated classification" })
  @ApiResponse({ status: 400, description: "Malformed value, unknown field, or empty payload" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "STAFF / ADMIN only" })
  @ApiResponse({ status: 404, description: "Medicine not found" })
  update(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdateMedicineTaxClassificationDto,
  ) {
    return this.taxClassificationService.update(id, dto);
  }
}