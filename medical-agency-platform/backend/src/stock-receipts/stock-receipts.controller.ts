import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";
import { STOCK_RECEIPT_MAX_BYTES } from "../config/configuration";
import { StockReceiptsService } from "./stock-receipts.service";
import {
  CreateManualReceiptDto,
  DecideReceiptDto,
  QueryStockReceiptsDto,
  RematchReceiptItemDto,
  UpdateReceiptDto,
} from "./dto/stock-receipts.dto";

/**
 * Supplier bill workflow API (Phase 6).
 *
 *   POST   /api/stock-receipts/upload              staff+admin  upload a bill
 *   POST   /api/stock-receipts/manual              staff+admin  type a bill in
 *   GET    /api/stock-receipts                     staff+admin  list
 *   GET    /api/stock-receipts/:id                 staff+admin  review screen
 *   GET    /api/stock-receipts/:id/document        staff+admin  the original bill
 *   POST   /api/stock-receipts/:id/re-extract      staff+admin  retry extraction
 *   PUT    /api/stock-receipts/:id                 staff+admin  apply corrections
 *   GET    /api/stock-receipts/:id/validate         staff+admin  live issues
 *   GET    /api/stock-receipts/:id/audit            staff+admin  chain of custody
 *   GET    /api/stock-receipts/lines/:itemId/medicines  staff+admin  search
 *   PUT    /api/stock-receipts/lines/:itemId/medicine   staff+admin  confirm
 *   POST   /api/stock-receipts/:id/submit          staff+admin  -> owner
 *   POST   /api/stock-receipts/:id/approve         ADMIN ONLY  -> inventory
 *   POST   /api/stock-receipts/:id/reject          ADMIN ONLY
 *
 * AUTHORIZATION. The class-level guard admits STAFF and ADMIN only, so a
 * customer can never list, read, or download a supplier bill -- a bill reveals
 * what the business pays its suppliers, which is commercially sensitive.
 * `approve` and `reject` add a SECOND, service-level check that the actor is
 * ADMIN, because only the owner may authorise a stock increase. That inner
 * check is deliberate: it protects the endpoint even if the decorator is ever
 * mis-edited.
 *
 * There is no endpoint that sets a status, a stock quantity, or an inventory
 * batch directly. Status only ever changes through submit/approve/reject, and
 * inventory only ever changes inside approve().
 */

/** Multipart field carrying the supplier bill. */
export const STOCK_RECEIPT_FILE_FIELD = "file";

@ApiTags("stock-receipts")
@Controller("stock-receipts")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.STAFF, Role.ADMIN)
@ApiBearerAuth()
export class StockReceiptsController {
  constructor(private readonly receipts: StockReceiptsService) {}

  @Post("upload")
  @ApiOperation({
    summary: "Upload a supplier bill and extract its lines — STAFF/ADMIN only",
    description:
      "Stores the bill privately, creates a stock receipt, and runs extraction. " +
      "The receipt always lands in REVIEW_REQUIRED on success (or FAILED with a " +
      "reason) and NEVER changes live inventory. Extraction is a review aid only.",
  })
  @ApiConsumes("multipart/form-data")
  @ApiResponse({ status: 201, description: "Receipt created and extracted; review required" })
  @ApiResponse({ status: 400, description: "Missing, empty or unsupported document" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Customers may not upload bills" })
  @ApiResponse({ status: 413, description: "Document exceeds the size limit" })
  @UseInterceptors(
    FileInterceptor(STOCK_RECEIPT_FILE_FIELD, {
      // Enforced by multer before the handler runs; Nest maps LIMIT_FILE_SIZE
      // to HTTP 413. The same constant backs ReceiptDocumentService's own
      // check, so the HTTP boundary and the storage boundary cannot disagree.
      limits: { fileSize: STOCK_RECEIPT_MAX_BYTES },
    }),
  )
  async upload(@UploadedFile() file: Express.Multer.File, @CurrentUser() user: AuthenticatedUser) {
    if (!file) {
      throw new BadRequestException(
        `No file was uploaded (expected multipart field '${STOCK_RECEIPT_FILE_FIELD}')`,
      );
    }
    return this.receipts.createFromUpload(file, user);
  }

  @Post("manual")
  @ApiOperation({
    summary: "Create a stock receipt with no document, typed in by hand — STAFF/ADMIN only",
    description:
      "Goes straight to REVIEW_REQUIRED. Still requires review and owner approval, " +
      "and still cannot change live inventory on its own.",
  })
  @ApiResponse({ status: 201, description: "Manual receipt created; review required" })
  @ApiResponse({ status: 400, description: "Unknown supplier, duplicate invoice number, or invalid line" })
  async createManual(@Body() dto: CreateManualReceiptDto, @CurrentUser() user: AuthenticatedUser) {
    return this.receipts.createManual(dto, user);
  }

  @Get()
  @ApiOperation({ summary: "List stock receipts — STAFF/ADMIN only" })
  @ApiResponse({ status: 200, description: "Paginated receipts, newest first" })
  async findAll(@Query() query: QueryStockReceiptsDto) {
    return this.receipts.findAll(query);
  }

  @Get("lines/:itemId/medicines")
  @ApiOperation({
    summary: "Search the Master catalogue to resolve one receipt line — STAFF/ADMIN only",
    description:
      "Returns catalogue search results plus the matching engine's shortlist. " +
      "Read-only: nothing is applied. The reviewer confirms a choice explicitly.",
  })
  @ApiResponse({ status: 200, description: "Suggestions and search results" })
  @ApiResponse({ status: 404, description: "Unknown receipt line" })
  @ApiResponse({ status: 409, description: "The receipt is no longer editable" })
  async searchLineMedicines(
    @Param("itemId", ParseIntPipe) itemId: number,
    @Query("q", new DefaultValuePipe("")) q: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.receipts.searchMedicinesForLine(itemId, q, user);
  }

  @Put("lines/:itemId/medicine")
  @ApiOperation({
    summary: "Confirm which Master Medicine a receipt line refers to — STAFF/ADMIN only",
    description:
      "The only way a line's medicine becomes set after extraction. The medicine " +
      "must already exist; a receipt can never create one.",
  })
  @ApiResponse({ status: 200, description: "Line matched; receipt returned" })
  @ApiResponse({ status: 400, description: "That Master Medicine does not exist" })
  @ApiResponse({ status: 404, description: "Unknown receipt line" })
  @ApiResponse({ status: 409, description: "The receipt is no longer editable" })
  async confirmLineMedicine(
    @Param("itemId", ParseIntPipe) itemId: number,
    @Body() dto: RematchReceiptItemDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (dto.medicineId == null) {
      throw new BadRequestException("medicineId is required");
    }
    return this.receipts.confirmLineMedicine(itemId, dto.medicineId, user);
  }

  @Get(":id")
  @ApiOperation({ summary: "Full receipt detail for the review screen — STAFF/ADMIN only" })
  @ApiResponse({ status: 200, description: "Receipt with items, audit trail and live validation" })
  @ApiResponse({ status: 404, description: "Unknown receipt" })
  async findOne(@Param("id", ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.receipts.findOne(id, user);
  }

  @Get(":id/document")
  @ApiOperation({
    summary: "Download the original supplier bill — STAFF/ADMIN only",
    description:
      "Streams the stored bytes. The file is held in a private directory outside " +
      "every static web root, so this authenticated endpoint is the ONLY way to " +
      "read it; there is no public URL for a bill.",
  })
  @ApiResponse({ status: 200, description: "The original document" })
  @ApiResponse({ status: 403, description: "Customers may not read supplier bills" })
  @ApiResponse({ status: 404, description: "Unknown receipt, or no document on it" })
  async downloadDocument(
    @Param("id", ParseIntPipe) id: number,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, originalName, mimeType } = await this.receipts.getDocument(id, user);
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Length", buffer.length);
    // A bill filename is attacker-influenced text; `attachment` plus a stripped
    // name keeps it from being interpreted as a path or as inline HTML.
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${originalName.replace(/[^\w.\- ]+/g, "_")}"`,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(buffer);
  }

  @Post(":id/re-extract")
  @ApiOperation({
    summary: "Retry extraction for a FAILED receipt — STAFF/ADMIN only",
    description:
      "Re-runs the configured OCR provider against the stored document and " +
      "replaces the line set. Refused once the receipt is APPROVED, so a posted " +
      "receipt can never be rewritten.",
  })
  @ApiResponse({ status: 201, description: "Extraction re-run; receipt returned" })
  @ApiResponse({ status: 400, description: "No document on this receipt" })
  @ApiResponse({ status: 409, description: "The receipt is already approved" })
  async reExtract(@Param("id", ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    await this.receipts.runExtraction(id, user);
    return this.receipts.findOne(id, user);
  }

  @Get(":id/validate")
  @ApiOperation({
    summary: "Live validation verdict for the review screen — STAFF/ADMIN only",
    description:
      "Runs the same rules submit() runs. Read-only, so the UI can call it on " +
      "every edit. Errors block submission; warnings are shown but never block.",
  })
  @ApiResponse({ status: 200, description: "canSubmit plus every ERROR and WARNING" })
  async validate(@Param("id", ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    const receipt = await this.receipts.findOne(id, user);
    return receipt.validation;
  }

  @Get(":id/audit")
  @ApiOperation({ summary: "The append-only chain of custody for a receipt — STAFF/ADMIN only" })
  @ApiResponse({ status: 200, description: "Every recorded action, oldest first" })
  async audit(@Param("id", ParseIntPipe) id: number) {
    return this.receipts.getAuditTrail(id);
  }

  @Put(":id")
  @ApiOperation({
    summary: "Apply review corrections to a receipt — STAFF/ADMIN only",
    description:
      "Refused once the receipt is PENDING_APPROVAL or APPROVED, so the owner " +
      "always decides on exactly the data the reviewer submitted. The immutable " +
      "extracted values are never overwritten, so the correction history is kept.",
  })
  @ApiResponse({ status: 200, description: "Corrections applied; receipt returned" })
  @ApiResponse({ status: 400, description: "Unknown supplier or Master Medicine" })
  @ApiResponse({ status: 404, description: "Unknown receipt" })
  @ApiResponse({ status: 409, description: "The receipt is locked for editing" })
  async update(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdateReceiptDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.receipts.update(id, dto, user);
  }

  @Post(":id/submit")
  @ApiOperation({
    summary: "Submit a reviewed receipt to the owner — STAFF/ADMIN only",
    description:
      "Re-runs validation server-side; a single outstanding ERROR refuses the " +
      "request and returns the full issue list. On success the receipt becomes " +
      "PENDING_APPROVAL and becomes read-only, so the owner approves exactly " +
      "this data. Live inventory is still untouched.",
  })
  @ApiResponse({ status: 201, description: "Submitted; awaiting the owner's decision" })
  @ApiResponse({ status: 400, description: "Not ready: validation.issues lists everything to fix" })
  @ApiResponse({ status: 409, description: "Wrong status to submit from" })
  async submit(@Param("id", ParseIntPipe) id: number, @CurrentUser() user: AuthenticatedUser) {
    return this.receipts.submit(id, user);
  }

  @Post(":id/approve")
  @ApiOperation({
    summary: "Approve a receipt and post its stock — OWNER (ADMIN) ONLY",
    description:
      "The single point at which this workflow changes live inventory. Runs in " +
      "one transaction: batches are created (or topped up under a row lock) and " +
      "INWARD movements are written for every line, or nothing is posted at all. " +
      "Validation is re-run first, so the decision uses current data. A staff " +
      "account receives 403.",
  })
  @ApiResponse({ status: 201, description: "Approved; per-line batch and quantity results" })
  @ApiResponse({ status: 400, description: "Blocking validation errors; nothing was posted" })
  @ApiResponse({ status: 403, description: "Only the owner (ADMIN) may approve" })
  @ApiResponse({ status: 409, description: "The receipt is not awaiting approval" })
  async approve(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: DecideReceiptDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.receipts.approve(id, user, dto?.reason);
  }

  @Post(":id/reject")
  @ApiOperation({
    summary: "Reject a receipt — OWNER (ADMIN) ONLY",
    description:
      "Requires a reason so staff know what to correct. No inventory is touched, " +
      "and there is no path from a rejected receipt to a stock write: it must go " +
      "back through review and be submitted again.",
  })
  @ApiResponse({ status: 201, description: "Rejected with a reason" })
  @ApiResponse({ status: 400, description: "A rejection reason is required" })
  @ApiResponse({ status: 403, description: "Only the owner (ADMIN) may reject" })
  async reject(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: DecideReceiptDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.receipts.reject(id, user, dto?.reason);
  }
}
