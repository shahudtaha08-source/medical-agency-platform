import { Controller, Get, Param, ParseIntPipe, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { QueryTraceabilityDto } from "./dto/query-traceability.dto";
import { TraceabilityService } from "./traceability.service";

/**
 * Supplier traceability and batch stock ledger (ADMIN only).
 *
 *   GET /api/inventory/traceability                 the batch ledger
 *   GET /api/inventory/traceability/:id             one batch in full
 *   GET /api/inventory/traceability/:id/movements    that batch's movement trail
 *
 * AUTHORIZATION. The class-level `@Roles(Role.ADMIN)` is the security boundary
 * for this whole feature, and it is intentionally narrower than anything else
 * in the inventory area:
 *
 *   * `JwtAuthGuard` rejects anonymous callers.
 *   * `RolesGuard` + `@Roles(Role.ADMIN)` then rejects STAFF with 403 and
 *     CUSTOMER with 403.
 *
 * This cannot be satisfied by hiding a nav link, because the check lives on the
 * server. Staff and customers therefore cannot read supplier phone numbers,
 * addresses, emails or GSTIN, cannot see who approved a bill, and cannot read
 * the admin audit trail — even by calling the URL directly.
 */
@ApiTags("traceability")
@ApiBearerAuth()
@Controller("inventory/traceability")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class TraceabilityController {
  constructor(private readonly traceabilityService: TraceabilityService) {}

  @Get()
  @ApiOperation({
    summary: "Batch stock ledger (admin only)",
    description:
      "Paginated, filterable batch ledger joining supplier, invoice, medicine, " +
      "received / sold / remaining quantities. Quantities are derived from the " +
      "stock movement ledger, never from a client-supplied value.",
  })
  findAll(@Query() query: QueryTraceabilityDto) {
    return this.traceabilityService.findAll(query);
  }

  @Get(":id")
  @ApiOperation({
    summary: "Batch traceability detail (admin only)",
    description:
      "Full detail for one batch: medicine, supplier contact details, every " +
      "approved source receipt with its uploader and approver, and the " +
      "reconciled received / sold / remaining quantities.",
  })
  findOne(@Param("id", ParseIntPipe) id: number) {
    return this.traceabilityService.findOne(id);
  }

  @Get(":id/movements")
  @ApiOperation({
    summary: "Stock movement timeline for one batch (admin only)",
    description:
      "The append-only movement trail behind the batch's quantities, newest " +
      "first, with each movement classified by the reference number that " +
      "recorded it (supplier bill, order, or manual adjustment).",
  })
  findMovements(
    @Param("id", ParseIntPipe) id: number,
    @Query() query: QueryTraceabilityDto,
  ) {
    return this.traceabilityService.findMovements(id, query);
  }
}
