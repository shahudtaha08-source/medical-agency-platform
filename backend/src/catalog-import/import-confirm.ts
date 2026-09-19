import { BadRequestException } from "@nestjs/common";

/**
 * Confirmed-import contract (Phase 3.8E) — DB-free types + defensive guard.
 *
 * The reviewed preview is NOT trusted as an authorization to write: every
 * row is re-checked server-side. This module holds the shape of the
 * confirmation response and a pure structural guard used by the service so
 * the write path is safe even if it is ever called outside the HTTP DTO
 * pipeline.
 */

/** Minimal structural input for a confirmation row. */
export interface ConfirmCatalogRowInput {
  sourceRowNumber: number;
  medicineId: number;
  sellingPrice: number;
  discountPercent?: number | null;
  isActive?: boolean;
}

/** One row that was actually created in the Shop Catalog. */
export interface ConfirmedCatalogImportRow {
  sourceRowNumber: number;
  medicineId: number;
  /** Newly created shop entry id. */
  shopMedicineId: number;
  medicineName: string;
  manufacturerName: string;
  /** Fixed 2-decimal strings, matching the shop-catalog response convention. */
  sellingPrice: string;
  discountPercent: string | null;
  finalPrice: string;
  isActive: boolean;
}

/** Result of one atomic confirmation — create-only, all-or-nothing. */
export interface ConfirmCatalogImportResult {
  requestedRows: number;
  createdRows: number;
  created: ConfirmedCatalogImportRow[];
}

/**
 * Structural + business guard for confirmation rows. Throws
 * BadRequestException (HTTP 400) on the first violation. Purely in-memory —
 * performs no database access. Existence/uniqueness checks are separate.
 */
export function assertConfirmRowsValid(rows: ConfirmCatalogRowInput[]): void {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new BadRequestException("At least one row is required to confirm an import");
  }

  for (const row of rows) {
    const at = `row ${row?.sourceRowNumber ?? "?"}`;

    if (!Number.isInteger(row?.sourceRowNumber) || row.sourceRowNumber < 1) {
      throw new BadRequestException(`${at}: sourceRowNumber must be a positive integer`);
    }
    if (!Number.isInteger(row?.medicineId) || row.medicineId < 1) {
      throw new BadRequestException(`${at}: medicineId must be a positive integer`);
    }
    if (
      typeof row?.sellingPrice !== "number" ||
      !Number.isFinite(row.sellingPrice) ||
      row.sellingPrice < 0
    ) {
      throw new BadRequestException(`${at}: sellingPrice must be a finite number >= 0`);
    }
    if (
      row.discountPercent !== undefined &&
      row.discountPercent !== null &&
      (!Number.isFinite(row.discountPercent) ||
        row.discountPercent < 0 ||
        row.discountPercent > 100)
    ) {
      throw new BadRequestException(`${at}: discountPercent must be between 0 and 100`);
    }
    if (row.isActive !== undefined && typeof row.isActive !== "boolean") {
      throw new BadRequestException(`${at}: isActive must be a boolean`);
    }
  }
}
