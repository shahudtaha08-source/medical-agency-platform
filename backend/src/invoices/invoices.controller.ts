import { Controller, Get, Param, ParseIntPipe, Res, StreamableFile, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { InvoiceService } from "./invoice.service";
import { InvoicePdfService } from "./invoice-pdf.service";

/**
 * Invoice API (Phase 5.7).
 *
 *   GET /api/orders/:orderId/invoice  → CUSTOMER (own order) | STAFF | ADMIN, READ-ONLY
 *
 * The invoice is created ONLY internally via InvoiceService.createInvoiceForOrder()
 * — there is deliberately NO public create/update/delete endpoint on this
 * controller. This single read route returns the frozen stored invoice (with
 * its line items) exactly as created — never recalculated, never merged with
 * live tax data — or null (200) when the order exists but has no invoice yet.
 *
 * Authorization:
 *   - Authenticated (401 unauthenticated).
 *   - CUSTOMER: ownership enforced server-side from the JWT — another
 *     customer's or a nonexistent order is the same 404 (no existence leak).
 *   - STAFF/ADMIN: any order's invoice.
 *   - The customer is shown the SELLER's identity (GSTIN/address) because it
 *     is part of the invoice the customer legitimately holds; buyer data shown
 *     to a customer is always their own order's data.
 */
@ApiTags("orders")
@Controller("orders/:orderId/invoice")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class InvoicesController {
  constructor(
    private readonly invoiceService: InvoiceService,
    private readonly invoicePdfService: InvoicePdfService,
  ) {}

  @Get()
  @Roles(Role.CUSTOMER, Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Read an order's immutable GST invoice — CUSTOMER own, STAFF/ADMIN any",
    description:
      "Read-only. Returns the frozen stored invoice (header + line items) for an order, or null when " +
      "none exists yet. Invoices are created only by the internal InvoiceService and are immutable — " +
      "this route mutates nothing. CUSTOMER sees only their own order's invoice (foreign → 404); " +
      "STAFF/ADMIN see any. Values are the stored ones — never recalculated from live profiles/rates.",
  })
  @ApiParam({ name: "orderId", type: Number })
  @ApiResponse({ status: 200, description: "The immutable invoice with items, or null when none exists" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Forbidden for the given role" })
  @ApiResponse({ status: 404, description: "Order not found (or belongs to another customer)" })
  find(@Param("orderId", ParseIntPipe) orderId: number, @CurrentUser() user: AuthenticatedUser) {
    return this.invoiceService.findByOrder(orderId, user);
  }

  @Get("pdf")
  @Roles(Role.CUSTOMER, Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Download an order's invoice as a PDF — CUSTOMER own, STAFF/ADMIN any",
    description:
      "Read-only. Renders the FROZEN stored invoice (header + line items) into an application/pdf in-memory " +
      "document and streams it back (inline Content-Disposition). Nothing is recalculated and nothing is " +
      "written. CUSTOMER sees only their own order's invoice (foreign → 404); STAFF/ADMIN see any. 404 when " +
      "the order has no issued invoice yet.",
  })
  @ApiParam({ name: "orderId", type: Number })
  @ApiResponse({ status: 200, description: "application/pdf invoice document (inline)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Forbidden for the given role" })
  @ApiResponse({ status: 404, description: "Order not found (or belongs to another customer) / no invoice issued yet" })
  async download(
    @Param("orderId", ParseIntPipe) orderId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const pdfResult = await this.invoicePdfService.renderForOrder(orderId, user);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${pdfResult.fileFragment}.pdf"`);
    return new StreamableFile(pdfResult.buffer);
  }
}