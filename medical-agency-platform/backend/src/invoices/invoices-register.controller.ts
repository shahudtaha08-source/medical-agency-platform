import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { InvoiceService } from "./invoice.service";
import { InvoicePdfService } from "./invoice-pdf.service";
import { UnifiedInvoiceRegisterService } from "./unified-invoice-register.service";
import { QueryInvoicesDto } from "./dto/query-invoices.dto";
import { QueryUnifiedInvoicesDto, UNIFIED_REGISTER_SOURCES } from "./dto/query-unified-invoices.dto";

/**
 * Invoice register — GET /api/invoices (Phase 5.11).
 *
 * STAFF/ADMIN ONLY (CUSTOMER → 403, unauthenticated → 401). A read-only,
 * server-side paginated list of the frozen stored invoices with safe filters.
 * The register is deliberately separate from the order-scoped
 * InvoicesController (`/api/orders/:orderId/invoice` + `/pdf`) so the
 * customer-scoped contract stays untouched.
 *
 *   GET /api/invoices               → paginated register (invoices)
 *   GET /api/invoices/:id           → one frozen invoice, by its own id
 *   GET /api/invoices/:id/pdf       → the frozen invoice PDF (retrieve/reprint)
 *
 * SAFETY: rows are a safe subset of the frozen invoice — no credentials, no
 * signatures, no line items, and nothing recomputed from live profiles. All
 * filtering is parameterized Prisma `where` conditions over stored columns.
 * Re-sending a bill notice is NOT here — it is the shared, honest
 * `POST /api/notifications/send` (referenceType INVOICE) so every attempt is
 * recorded on the delivery ledger and an unconfigured channel is never faked.
 */
@ApiTags("invoices")
@Controller("invoices")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class InvoicesRegisterController {
  constructor(
    private readonly invoiceService: InvoiceService,
    private readonly invoicePdfService: InvoicePdfService,
    private readonly unifiedRegisterService: UnifiedInvoiceRegisterService,
  ) {}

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

  @Get("unified")
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Unified document register across online invoices, counter sales and supplier bills — STAFF/ADMIN only",
    description:
      "Returns one date-ordered, paginated timeline of all three immutable ledgers (`data` + `meta`). " +
      "Each row states its `source`, whether it is a SALE or a PURCHASE, and the counterparty role " +
      "(BUYER / SUPPLIER). Filters: source, free-text search over stored document/counterparty fields, " +
      "and an inclusive document-date range. Read-only; nothing is recalculated and null amounts stay null.",
  })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "pageSize", required: false, type: Number })
  @ApiQuery({ name: "source", required: false, enum: UNIFIED_REGISTER_SOURCES })
  @ApiQuery({ name: "search", required: false, type: String })
  @ApiQuery({ name: "fromDate", required: false, type: String })
  @ApiQuery({ name: "toDate", required: false, type: String })
  @ApiResponse({ status: 200, description: "Paginated unified document register" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF/ADMIN may read the register" })
  findAllUnified(@Query() query: QueryUnifiedInvoicesDto) {
    return this.unifiedRegisterService.findAll(query);
  }

  @Get(":id")
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Read one frozen invoice by id — STAFF/ADMIN only",
    description:
      "Returns the stored invoice (header + line items) exactly as created — never recalculated — or 404 " +
      "when no invoice has that id. Read-only.",
  })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 200, description: "The immutable invoice with items" })
  @ApiResponse({ status: 404, description: "No invoice with that id" })
  findOne(@Param("id", ParseIntPipe) id: number) {
    return this.invoiceService.findById(id);
  }

  @Get(":id/pdf")
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Retrieve / reprint a frozen invoice PDF by id — STAFF/ADMIN only",
    description:
      "Renders the FROZEN stored invoice into an application/pdf (inline) and streams it back. Nothing is " +
      "recalculated and nothing is written — a reprint is byte-identical in content to the first render.",
  })
  @ApiParam({ name: "id", type: Number })
  @ApiResponse({ status: 200, description: "application/pdf invoice document (inline)" })
  @ApiResponse({ status: 404, description: "No invoice with that id" })
  async downloadPdf(
    @Param("id", ParseIntPipe) id: number,
    @Res({ passthrough: true }) res: Response,
  ) {
    const pdf = await this.invoicePdfService.renderById(id);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${pdf.fileFragment}.pdf"`);
    return new StreamableFile(pdf.buffer);
  }
}
