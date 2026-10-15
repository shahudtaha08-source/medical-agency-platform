import { Controller, Get, Param, ParseIntPipe, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { QueryTraceabilityDto } from "./dto/query-traceability.dto";
import { TraceabilityService } from "./traceability.service";

/**
 * Supplier purchase history (ADMIN only).
 *
 *   GET /api/suppliers/:id/receipts
 *
 * This is deliberately a SEPARATE controller from the general suppliers
 * controller rather than an extra method on it. The existing suppliers
 * endpoints admit STAFF, and a method-level role override on a broadly
 * accessible controller is exactly the kind of thing that gets refactored away
 * later and silently re-opens a sensitive route. Owning the controller here
 * means the whole traceability surface has one guard, one decorator and one
 * place to audit.
 *
 * The response carries supplier contact details and the identity of the admin
 * who approved each bill, so it is admin-only for the same reason the ledger is.
 */
@ApiTags("traceability")
@ApiBearerAuth()
@Controller("suppliers")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class SupplierTraceabilityController {
  constructor(private readonly traceabilityService: TraceabilityService) {}

  @Get(":id/receipts")
  @ApiOperation({
    summary: "Approved purchase history for one supplier (admin only)",
    description:
      "Paginated history of every approved bill from this supplier, with the " +
      "scan timestamp, the staff member who uploaded it, the admin who " +
      "approved it, and paid / free / total quantities.",
  })
  findSupplierReceipts(
    @Param("id", ParseIntPipe) id: number,
    @Query() query: QueryTraceabilityDto,
  ) {
    return this.traceabilityService.findSupplierReceipts(id, query);
  }
}
