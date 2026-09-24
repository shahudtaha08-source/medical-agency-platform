import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { InvoiceService } from "./invoice.service";
import { QueryInvoicesDto } from "./dto/query-invoices.dto";

/**
 * Invoice register — GET /api/invoices (Phase 5.11).
 *
 * STAFF/ADMIN ONLY (CUSTOMER → 403, unauthenticated → 401). A read-only,
 * server-side paginated list of the frozen stored invoices with safe filters.
 * The register is deliberately separate from the order-scoped
 * InvoicesController (`/api/orders/:orderId/invoice` + `/pdf`) so the
 * customer-scoped contract stays untouched.
 *
 * SAFETY: rows are a safe subset of the frozen invoice — no credentials, no
 * signatures, no line items, and nothing recomputed from live profiles. All
 * filtering is parameterized Prisma `where` conditions over stored columns.
 */
@ApiTags("invoices")
@Controller("invoices")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class InvoicesRegisterController {
  constructor(private readonly invoiceService: InvoiceService) {}

  @Get()
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Invoice register — STAFF/ADMIN only",
    description:
      "Returns a paginated list of the immutable stored invoices (`data` + `meta`) with safe filters: " +
      "invoice number, exact order id, frozen buyer email, and issue-date range. Read-only; nothing is " +
      "recalculated and client input is applied only through parameterized stored-column filters.",
  })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "pageSize", required: false, type: Number })
  @ApiQuery({ name: "invoiceNumber", required: false, type: String })
  @ApiQuery({ name: "orderId", required: false, type: Number })
  @ApiQuery({ name: "customerEmail", required: false, type: String })
  @ApiQuery({ name: "fromDate", required: false, type: String })
  @ApiQuery({ name: "toDate", required: false, type: String })
  @ApiResponse({ status: 200, description: "Paginated invoice register" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF/ADMIN may read the invoice register" })
  findAll(@Query() query: QueryInvoicesDto) {
    return this.invoiceService.findAllRegister(query);
  }
}