import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, ParseIntPipe, Post, Res, ServiceUnavailableException, StreamableFile, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { CreditNoteError, CreditNotesService } from "./credit-notes.service";
import { CreditNotePdfService } from "./credit-note-pdf.service";
import { CreateCreditNoteDto } from "./dto/create-credit-note.dto";

/**
 * Credit Note API (Phase 5.9).
 *
 *   GET  /api/orders/:orderId/credit-note → CUSTOMER (own) | STAFF | ADMIN, READ-ONLY
 *   POST /api/orders/:orderId/credit-note → STAFF | ADMIN, empty body, idempotent
 *
 * Credit notes are created ONLY via the internal
 * CreditNotesService.createCreditNoteForRefund() (or the guarded POST route,
 * which merely invokes the same internal service with an empty body). The
 * amounts, tax reversal, rates, identities, and invoice reference are derived
 * server-side from the refunded Payment and the frozen Invoice — NOTHING is
 * accepted from the client.
 *
 * Authorization:
 *   - Authenticated (401 unauthenticated).
 *   - GET  CUSTOMER: ownership enforced server-side from the JWT — another
 *     customer's or a nonexistent order is the same 404 (no existence leak).
 *   - GET  STAFF/ADMIN: any order's credit note.
 *   - POST STAFF/ADMIN only; the create is IDEMPOTENT (a second call returns
 *     the existing credit note unchanged, 200), and a payment that has not
 *     been fully refunded / an invoice that does not reconcile / a PENDING
 *     seller configuration is a controlled 4xx/5xx — never a fabricated
 *     document.
 */
@ApiTags("orders")
@Controller("orders/:orderId/credit-note")
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class CreditNotesController {
  constructor(
    private readonly creditNotesService: CreditNotesService,
    private readonly creditNotePdfService: CreditNotePdfService,
  ) {}

  @Get()
  @Roles(Role.CUSTOMER, Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Read an order's immutable credit note — CUSTOMER own, STAFF/ADMIN any",
    description:
      "Read-only. Returns the frozen stored credit note (header + reversed line items) for an order, " +
      "or null when none exists yet. Credit notes are created only by the internal CreditNotesService " +
      "and are immutable — this route mutates nothing. CUSTOMER sees only their own order's credit note " +
      "(foreign → 404); STAFF/ADMIN see any. Values are the stored ones — never recalculated.",
  })
  @ApiParam({ name: "orderId", type: Number })
  @ApiResponse({ status: 200, description: "The immutable credit note with items, or null when none exists" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Forbidden for the given role" })
  @ApiResponse({ status: 404, description: "Order not found (or belongs to another customer)" })
  find(@Param("orderId", ParseIntPipe) orderId: number, @CurrentUser() user: AuthenticatedUser) {
    return this.creditNotesService.findByOrder(orderId, user);
  }

  @Get("pdf")
  @Roles(Role.CUSTOMER, Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary: "Download an order's credit note as a PDF — CUSTOMER own, STAFF/ADMIN any",
    description:
      "Read-only. Renders the FROZEN stored credit note (header + reversed line items) into an " +
      "application/pdf in-memory document and streams it back (inline Content-Disposition). Nothing is " +
      "recalculated and nothing is written. CUSTOMER sees only their own order's credit note (foreign → 404); " +
      "STAFF/ADMIN see any. 404 when the order has no issued credit note yet.",
  })
  @ApiParam({ name: "orderId", type: Number })
  @ApiResponse({ status: 200, description: "application/pdf credit note document (inline)" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Forbidden for the given role" })
  @ApiResponse({ status: 404, description: "Order not found (or belongs to another customer) / no credit note issued yet" })
  async download(
    @Param("orderId", ParseIntPipe) orderId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const pdfResult = await this.creditNotePdfService.renderForOrder(orderId, user);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${pdfResult.fileFragment}.pdf"`);
    return new StreamableFile(pdfResult.buffer);
  }

  @Post()
  @Roles(Role.STAFF, Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Create an order's credit note after its full refund — STAFF/ADMIN only, empty body, idempotent",
    description:
      "Derives the credit note server-side from the order's REFUNDED payment (Phase 5.8 refund " +
      "reconciliation metadata) and its issued invoice (whose amounts/tax/seller/buyer/POS rows are " +
      "REVERSED verbatim). The body must be empty — any client field (amount, refundAmount, tax, " +
      "gstRate, invoiceNumber, seller, buyer, ...) is a 400. Idempotent: a credit note that already " +
      "exists for the refund is returned unchanged (200). Controlled failures: 404 (no payment / no " +
      "invoice), 409 (payment not fully refunded / metadata incomplete / reconciliation mismatch), " +
      "400 (unsupported MANUAL payment), 503 (seller configuration still PENDING) — nothing is fabricated.",
  })
  @ApiParam({ name: "orderId", type: Number })
  @ApiBody({ type: CreateCreditNoteDto, required: false, description: "Must be empty" })
  @ApiResponse({ status: 200, description: "The created (or pre-existing) immutable credit note" })
  @ApiResponse({ status: 400, description: "Client-supplied fields or a MANUAL (unsupported) payment" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF/ADMIN may create a credit note" })
  @ApiResponse({ status: 404, description: "Order payment/invoice not found" })
  @ApiResponse({ status: 409, description: "Payment not fully refunded, refund metadata incomplete, or reconciliation mismatch" })
  @ApiResponse({ status: 503, description: "Seller pricing tax mode is still PENDING" })
  async create(@Param("orderId", ParseIntPipe) orderId: number, @Body() _dto: CreateCreditNoteDto) {
    try {
      return await this.creditNotesService.createForOrder(orderId);
    } catch (err) {
      if (err instanceof CreditNoteError) {
        switch (err.code) {
          case "PAYMENT_NOT_FOUND":
          case "ORDER_NOT_FOUND":
          case "INVOICE_NOT_FOUND":
            throw new NotFoundException(err.message);
          case "UNSUPPORTED_PROVIDER":
            throw new BadRequestException(err.message);
          case "MISSING_SELLER_PROFILE":
          case "PENDING_TAX_MODE":
            throw new ServiceUnavailableException(err.message);
          case "INVALID_INVOICE":
          case "PAYMENT_NOT_REFUNDED":
          case "REFUND_METADATA_INCOMPLETE":
          case "CURRENCY_MISMATCH":
          case "REFUND_AMOUNT_MISMATCH":
          case "INVOICE_REFUND_MISMATCH":
          default:
            throw new ConflictException(err.message);
        }
      }
      throw err;
    }
  }
}