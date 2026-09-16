/**
 * Future client catalog input contract — DATA-INDEPENDENT foundation.
 *
 * A client catalog (CSV/XLSX/API/manually prepared) will eventually be
 * parsed into rows of this shape. The contract deliberately distinguishes:
 *
 *   REQUIRED FOR MATCHING  — clientSku / name / manufacturerName (at least
 *                            one reliable identifier must be present)
 *   OPTIONAL REFERENCE     — composition, strength, packSize (help humans
 *                            confirm matches; never fabricated)
 *   SHOP-SPECIFIC          — sellingPrice, discountPercent, isActive
 *                            (ShopMedicine fields; NEVER sourced from
 *                            Master MRP or InventoryBatch prices)
 *
 * Everything except the shop-specific fields is optional — a client may
 * supply any subset. Row validity is decided by validateRow(), not by the
 * presence of any single field.
 *
 * No database columns exist for this contract (by design, this phase).
 */

/** Match tier produced by the matching engine (see match-master-medicine.ts). */
export type MatchStatus = "MATCHED" | "UNMATCHED" | "AMBIGUOUS";

export interface ClientCatalogRow {
  /** Client's stable product code, when they provide one (optional). */
  clientSku?: string;
  /** Client's product/display name (optional but usually present). */
  name?: string;
  /** Manufacturer/brand name as the client spells it (optional). */
  manufacturerName?: string;
  /** Raw composition string, e.g. "Paracetamol (650mg)" (optional). */
  composition?: string;
  /** Free-form strength hint, e.g. "650" or "650mg" (optional). */
  strength?: string;
  /** Pack size as the client writes it, e.g. "10 x 10" (optional). */
  packSize?: string;

  /** Shop selling price — REQUIRED for a row to be importable (>= 0). */
  sellingPrice?: number;
  /** Optional discount percentage (0–100 when supplied). */
  discountPercent?: number;
  /** Shop visibility; defaults to true when absent. */
  isActive?: boolean;
}

/** Normalized form of a client row (all trimming/casing decided up front). */
export interface NormalizedClientRow {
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

/** Reasons a row can never be imported even with a perfect match. */
export type RowIssue =
  | "MISSING_PRICE"
  | "NEGATIVE_PRICE"
  | "INVALID_DISCOUNT"
  | "NO_MATCHING_FIELDS";

/**
 * Normalize a raw client row: trim strings, null out empties, canonicalize
 * the shop-specific flags. Never throws — clients send messy data; the
 * validate step decides acceptability.
 */
export function normalizeRow(row: ClientCatalogRow): NormalizedClientRow {
  const trimmed = (v?: string) => {
    const s = v?.trim();
    return s ? s : null;
  };

  return {
    clientSku: trimmed(row.clientSku),
    name: trimmed(row.name),
    manufacturerName: structurallyValidName(row.manufacturerName),
    composition: trimmed(row.composition),
    strength: trimmed(row.strength),
    packSize: trimmed(row.packSize),
    sellingPrice:
      typeof row.sellingPrice === "number" && Number.isFinite(row.sellingPrice)
        ? row.sellingPrice
        : null,
    discountPercent:
      typeof row.discountPercent === "number" && Number.isNaN(row.discountPercent) === false
        ? row.discountPercent
        : null,
    isActive: row.isActive ?? true,
  };
}

/** Names that are whitespace/placeholder junk cannot drive a match. */
function structurallyValidName(v?: string): string | null {
  const s = v?.trim();
  if (!s) return null;
  if (/^(n\/?a|none|null|undefined|-+)$/i.test(s)) return null;
  return s;
}
