import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Role } from "@prisma/client";
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CatalogImportService } from "./catalog-import.service";
import { ClientCatalogParseError } from "./client-catalog-parser";
import { ConfirmCatalogImportDto } from "./dto/confirm-catalog-import.dto";

/**
 * Staff/Admin catalog import API.
 *
 *   POST /api/catalog-import/preview — read-only preview of a client CSV
 *     (parse → normalize → validate → master match). Performs NO writes.
 *   POST /api/catalog-import/confirm — create-only, atomic commit of the
 *     human-reviewed rows into the Shop Catalog. Never creates a Medicine,
 *     never overwrites an existing shop entry.
 *
 * The controller stays thin: request shaping/validation lives in the DTOs,
 * and all business rules live in CatalogImportService.
 *
 * Authorization matrix:
 *   STAFF / ADMIN → 200/201
 *   CUSTOMER      → 403 (RolesGuard)
 *   Unauthenticated → 401 (JwtAuthGuard)
 */

/** Multipart field carrying the client catalog file. */
export const CATALOG_IMPORT_FILE_FIELD = "file";

/** Maximum accepted upload size (10 MB) — generous for multi-thousand-row catalogs. */
export const CATALOG_IMPORT_MAX_BYTES = 10 * 1024 * 1024;

/** MIME types that may legitimately carry CSV content. */
const CSV_TEXT_MIMETYPES = new Set([
  "text/csv",
  "application/csv",
  "text/plain",
  "application/octet-stream",
]);

/** MIME types that are definitively NOT CSV (spreadsheets, docs, images). */
const UNSUPPORTED_DOCUMENT_MIMETYPES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
  "application/vnd.ms-excel", // .xls
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
  "application/zip",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
]);

/**
 * Accept only CSV-shaped uploads. The filename and multipart Content-Type are
 * both client-controlled, so neither is trusted alone: the file is accepted
 * when its name ends in .csv OR its MIME type is a CSV/text type — unless
 * the MIME type is an explicitly-known unsupported document/binary format.
 * Content is additionally validated by the CSV parser (safe parse errors).
 */
export function isSupportedCsvUpload(file: Express.Multer.File): boolean {
  const filename = (file.originalname ?? "").toLowerCase();
  const mimetype = (file.mimetype ?? "").toLowerCase();

  if (!filename && !mimetype) return false;
  if (UNSUPPORTED_DOCUMENT_MIMETYPES.has(mimetype)) return false;

  return filename.endsWith(".csv") || CSV_TEXT_MIMETYPES.has(mimetype);
}

@ApiTags("catalog-import")
@Controller("catalog-import")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.STAFF, Role.ADMIN)
@ApiBearerAuth()
export class CatalogImportController {
  constructor(private readonly catalogImportService: CatalogImportService) {}

  /**
   * POST /api/catalog-import/preview
   * Upload a client catalog CSV and get the full preview:
   * parse → normalize → validate → MATCHED / UNMATCHED / AMBIGUOUS.
   * PREVIEW ONLY — no business records are created, updated, or deleted.
   */
  @Post("preview")
  @ApiOperation({
    summary: "Preview a client catalog CSV with master matching — STAFF/ADMIN only",
    description:
      "Uploads a CSV (multipart field 'file') and returns the complete import preview: " +
      "aggregate counts plus per-row validation and MATCHED / UNMATCHED / AMBIGUOUS " +
      "classification with safe review information. Nothing is written to the database.",
  })
  @ApiConsumes("multipart/form-data")
  @ApiResponse({
    status: 200,
    description:
      "Import preview with headers, total/valid/invalid/matched/unmatched/ambiguous rows, per-row entries and errors",
  })
  @ApiResponse({ status: 400, description: "Missing/empty file, unsupported format, or malformed CSV" })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF and ADMIN may preview catalog imports" })
  @ApiResponse({ status: 413, description: "File exceeds the size limit" })
  @UseInterceptors(
    FileInterceptor(CATALOG_IMPORT_FILE_FIELD, {
      // Oversized uploads are rejected by multer before the handler; Nest maps
      // LIMIT_FILE_SIZE to HTTP 413.
      limits: { fileSize: CATALOG_IMPORT_MAX_BYTES },
    }),
  )
  async preview(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException(
        `No file was uploaded (expected multipart field '${CATALOG_IMPORT_FILE_FIELD}')`,
      );
    }
    if (file.size <= 0) {
      throw new BadRequestException("The uploaded file is empty");
    }
    if (!isSupportedCsvUpload(file)) {
      throw new BadRequestException(
        "Unsupported file format — only CSV is supported in this phase (XLSX is not yet available)",
      );
    }

    const csv = file.buffer.toString("utf8");
    try {
      return await this.catalogImportService.previewCsv(csv);
    } catch (err) {
      if (err instanceof ClientCatalogParseError) {
        throw new BadRequestException(err.message);
      }
      // Anything else is unexpected → default 500; Nest's exception layer
      // serializes a generic error without exposing stack traces.
      throw err;
    }
  }

  /**
   * POST /api/catalog-import/confirm
   * Commit human-reviewed rows to the Shop Catalog (create-only).
   *
   * JSON body: `{ rows: [{ sourceRowNumber, medicineId, sellingPrice,
   * discountPercent?, isActive? }] }`. Every row is revalidated server-side
   * and the whole batch is written in ONE atomic transaction — any conflict
   * or failure rolls everything back (no partial imports). Master Medicine
   * records are never created, and existing Shop Catalog entries are never
   * overwritten.
   */
  @Post("confirm")
  @ApiOperation({
    summary: "Confirm a reviewed catalog import — STAFF/ADMIN only",
    description:
      "Creates Shop Catalog entries for the reviewed rows in a single atomic, " +
      "create-only transaction. Existing Master Medicines only (never creates a " +
      "Medicine); 404 if a medicineId does not exist; 409 if a medicine is " +
      "already in the Shop Catalog, duplicated in the request, or inserted " +
      "concurrently. Nothing is written when the batch fails.",
  })
  @ApiResponse({
    status: 201,
    description: "All reviewed rows were created atomically in the Shop Catalog",
  })
  @ApiResponse({
    status: 400,
    description: "Malformed body or invalid price/discount/row values",
  })
  @ApiResponse({ status: 401, description: "Unauthenticated" })
  @ApiResponse({ status: 403, description: "Only STAFF and ADMIN may confirm catalog imports" })
  @ApiResponse({ status: 404, description: "One or more Master Medicine ids do not exist" })
  @ApiResponse({
    status: 409,
    description:
      "Duplicate medicineId in the request, medicine already in the Shop Catalog, or a concurrent conflict",
  })
  async confirm(@Body() dto: ConfirmCatalogImportDto) {
    return this.catalogImportService.confirm(dto);
  }
}
