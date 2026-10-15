import {
  ClientCatalogRow,
  RowIssue,
  normalizeRow,
} from "./client-catalog-row";

export type { RowIssue, NormalizedClientRow } from "./client-catalog-row";

/**
 * Row-level validation of the SHOP-SPECIFIC fields only.
 * Matching quality is a separate concern (match-master-medicine.ts).
 *
 * Rules (per phase contract):
 *   - sellingPrice required and >= 0 (client price is the source of truth —
 *     never Master MRP, never InventoryBatch prices)
 *   - discountPercent 0–100 when supplied
 *   - at least one reliable matching field present (sku / name)
 */
export function validateRow(row: ClientCatalogRow): RowIssue[] {
  const n = normalizeRow(row);
  const issues: RowIssue[] = [];

  if (n.sellingPrice === null) issues.push("MISSING_PRICE");
  else if (n.sellingPrice < 0) issues.push("NEGATIVE_PRICE");

  if (n.discountPercent !== null && (n.discountPercent < 0 || n.discountPercent > 100)) {
    issues.push("INVALID_DISCOUNT");
  }

  if (!n.clientSku && !n.name) issues.push("NO_MATCHING_FIELDS");

  return issues;
}

/** Convenience predicate for the eventual preview grouping. */
export function isRowImportable(row: ClientCatalogRow): boolean {
  return validateRow(row).length === 0;
}
