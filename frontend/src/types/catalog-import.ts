/**
 * Staff/Admin Catalog Import Preview types.
 *
 * These mirror the response of POST /api/catalog-import/preview (STAFF/ADMIN
 * only). The endpoint is PREVIEW-ONLY: it parses, normalizes, validates and
 * master-matches the uploaded CSV and returns the full review without writing
 * anything to the database.
 *
 * Deliberately absent — this phase ships no import/commit action and the API
 * never returns them: no Medicine/ShopMedicine IDs to "apply", no inventory
 * references, no pricing overrides, no status changes.
 */

/** Match tier outcome produced by the backend's conservative matcher. */
export type CatalogMatchStatus = "MATCHED" | "UNMATCHED" | "AMBIGUOUS";

/** Field set of the client catalog row contract (all optional). */
export type CatalogClientField =
  | "clientSku"
  | "name"
  | "manufacturerName"
  | "composition"
  | "strength"
  | "packSize"
  | "sellingPrice"
  | "discountPercent"
  | "isActive";

/** One client catalog row as coerced by the backend CSV parser. */
export interface CatalogClientRow {
  clientSku?: string;
  name?: string;
  manufacturerName?: string;
  composition?: string;
  strength?: string;
  packSize?: string;
  sellingPrice?: number;
  discountPercent?: number;
  isActive?: boolean;
}

/** Canonical normalized client row (strings trimmed, empty cells nulled). */
export interface CatalogNormalizedRow {
  clientSku: string | null;
  name: string | null;
  manufacturerName: string | null;
  composition: string | null;
  strength: string | null;
  packSize: string | null;
  sellingPrice: number | null;
  discountPercent: number | null;
  isActive: boolean;
}

/** Cell-level coercion problem found while parsing a CSV row. */
export interface CatalogParseIssue {
  field: CatalogClientField;
  reason: string;
}

/** Safe master-medicine reference returned inside a match outcome. */
export interface CatalogMatchCandidate {
  medicineId: number;
  name: string;
  manufacturerName: string;
  packSizeRaw: string;
}

/** Safe, database-free master matching outcome for a preview row. */
export interface CatalogPreviewMatch {
  status: CatalogMatchStatus;
  medicineId: number | null;
  medicineName: string | null;
  manufacturerName: string | null;
  packSizeRaw: string | null;
  /** Tier that produced the decision (1–5; 0 when no candidates). */
  tier: number;
  /** Safe, human-readable reason. Never a stack trace. */
  reason: string;
  /** The pick for MATCHED, the options for AMBIGUOUS. */
  candidates: CatalogMatchCandidate[];
}

/** One row-level issue tied to a source line: field + safe reason. */
export interface CatalogRowError {
  rowNumber: number;
  field: string;
  reason: string;
}

/** Per-row entry of the import preview. */
export interface CatalogPreviewRow {
  rowNumber: number;
  /** True when the row has no parse and no validation issues. */
  importable: boolean;
  /** Original string cells (column -> text), exactly as in the file. */
  raw: Partial<Record<CatalogClientField, string>>;
  /** Coerced client row (numbers/booleans materialized). */
  row: CatalogClientRow;
  /** Canonical normalized form — ready for the matching phase. */
  normalized: CatalogNormalizedRow;
  /** Cell-level coercion problems found while parsing. */
  parseIssues: CatalogParseIssue[];
  /** Business-rule issues (MISSING_PRICE, INVALID_DISCOUNT, ...). */
  issues: string[];
  /** Flattened row + field + reason errors (parse and validation). */
  errors: CatalogRowError[];
  /** Master matching outcome; invalid rows keep this null and never match. */
  match: CatalogPreviewMatch | null;
}

/** Full preview returned by the backend: summary counts + per-row entries. */
export interface CatalogImportPreview {
  headers: CatalogClientField[];
  totalRows: number;
  validRows: number;
  invalidRows: number;
  matchedRows: number;
  unmatchedRows: number;
  ambiguousRows: number;
  rows: CatalogPreviewRow[];
  errors: CatalogRowError[];
}