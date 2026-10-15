import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CreditNotesService } from "./credit-notes.service";
import { QueryCreditNotesDto } from "./dto/query-credit-notes.dto";

/**
 * Credit-note register — GET /api/credit-notes (Phase 5.11).
 *
 * STAFF/ADMIN ONLY (CUSTOMER → 403, unauthenticated → 401). A read-only,
 * server-side paginated list of the frozen stored credit notes with safe
 * filters. Deliberately separate from the order-scoped CreditNotesController
 * (`/api/orders/:orderId/credit-note` + `/pdf`) so the customer-scoped
 * contract stays untouched.
 *
 * SAFETY: rows are a safe subset of the frozen credit note — no credentials,
 * no signatures, no line items, and nothing recomputed from live profiles.
 * All filtering is parameterized Prisma `where` conditions over stored columns.
 */
@ApiTags("credit-notes")
@Controller("credit-notes")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class CreditNotesRegisterController {
  constructor(private readonly creditNotesService: CreditNotesService) {}

  @Get()
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Credit-note register — STAFF/ADMIN only",
    description:
      "Returns a paginated list of the immutable stored credit notes (`data` + `meta`) with safe filters: " +
      "credit-note number, original invoice number, exact order id, frozen buyer email, and issue-date range. " +
      "Read-only; nothing is recalculated and client input is applied only through parameterized stored-column filters.",
  })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "pageSize", required: false, type: Number })
  @ApiQuery({ name: "creditNoteNumber", required: false, type: String })
  @ApiQuery({ name: "invoiceNumber", required: false, type: String })
  @ApiQuery({ name: "orderId", required: false, type: Number })
  @ApiQuery({ name: "customerEmail", required: false, type: String })
  @ApiQuery({ name: "fromDate", required: false, type: String })
  @ApiQuery({ name: "toDate", required: false, type: String })
  @ApiResponse({ status: 200, description: "Paginated credit-note register" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF/ADMIN may read the credit-note register" })
  findAll(@Query() query: QueryCreditNotesDto) {
    return this.creditNotesService.findAllRegister(query);
  }
}