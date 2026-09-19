import {
  ClientCatalogRow,
  NormalizedClientRow,
  normalizeRow,
} from "./client-catalog-row";
import {
  ClientCatalogParseIssue,
  ParsedClientCatalog,
  ParsedClientCatalogRow,
} from "./client-catalog-parser";
import { RowIssue, validateRow } from "./row-validation";

/**
 * DB-free preview assembly: parse -> normalize -> validate. Matching is a
 * later, separate stage (buildImportPreview makes no database calls and does
 * not run the matching engine — valid rows are handed to it unchanged).
 *
 * WRITES NOTHING and READS NOTHING from the database.
 */

/** One row-level error tied to a source line in the imported file. */
export interface ClientCatalogRowError {
  rowNumber: number;
  field: string;
  reason: string;
}

/** Per-row entry of the import preview. */
export interface ClientCatalogPreviewRow {
  rowNumber: number;
  /** True when the row has no parse and no validation issues. */
  importable: boolean;
  /** Original string cells (column -> text), exactly as in the file. */
  raw: Partial<Record<keyof ClientCatalogRow, string>>;
  /** Coerced client row (numbers/booleans materialized). */
  row: ClientCatalogRow;
  /** Canonical normalized form — ready for the matching phase. */
  normalized: NormalizedClientRow;
  /** Cell-level coercion problems found while parsing. */
  parseIssues: ClientCatalogParseIssue[];
  /** Business-rule issues from the existing validateRow(). */
  issues: RowIssue[];
  /** Flattened row + field + reason errors (parse and validation). */
  errors: ClientCatalogRowError[];
}

export interface ClientCatalogImportResult {
  headers: (keyof ClientCatalogRow)[];
  totalRows: number;
  validRows: number;
  invalidRows: number;
  rows: ClientCatalogPreviewRow[];
  errors: ClientCatalogRowError[];
}

const ISSUE_ERROR: Readonly<
  Record<RowIssue, { field: string; reason: string }>
> = {
  MISSING_PRICE: {
    field: "sellingPrice",
    reason: "Selling price is required",
  },
  NEGATIVE_PRICE: {
    field: "sellingPrice",
    reason: "Selling price must be 0 or greater",
  },
  INVALID_DISCOUNT: {
    field: "discountPercent",
    reason: "Discount must be between 0 and 100",
  },
  NO_MATCHING_FIELDS: {
    field: "name",
    reason: "At least one matching field (clientSku or name) is required",
  },
};

/** Assemble the import preview for a parsed catalog. Pure, DB-free. */
export function buildImportPreview(
  parsed: ParsedClientCatalog,
): ClientCatalogImportResult {
  const rows: ClientCatalogPreviewRow[] = [];
  const errors: ClientCatalogRowError[] = [];

  for (const parsedRow of parsed.rows) {
    const preview = buildPreviewRow(parsedRow);
    rows.push(preview);
    errors.push(...preview.errors);
  }

  const validRows = rows.filter((r) => r.importable).length;

  return {
    headers: parsed.headers,
    totalRows: rows.length,
    validRows,
    invalidRows: rows.length - validRows,
    rows,
    errors,
  };
}

function buildPreviewRow(
  parsedRow: ParsedClientCatalogRow,
): ClientCatalogPreviewRow {
  const { row, raw, rowNumber, parseIssues } = parsedRow;
  const normalized = normalizeRow(row);

  // An unparseable-but-present price cell already reported itself; do not
  // additionally report the price as "missing".
  const priceParseFailed = parseIssues.some(
    (i) => i.field === "sellingPrice",
  );
  const issues = validateRow(row).filter(
    (issue) => !(priceParseFailed && issue === "MISSING_PRICE"),
  );

  const parseErrors: ClientCatalogRowError[] = parseIssues.map((issue) => ({
    rowNumber,
    field: issue.field,
    reason: issue.reason,
  }));

  const issueErrors: ClientCatalogRowError[] = issues.map((issue) => ({
    rowNumber,
    field: ISSUE_ERROR[issue].field,
    reason: ISSUE_ERROR[issue].reason,
  }));

  return {
    rowNumber,
    importable: parseIssues.length === 0 && issues.length === 0,
    raw,
    row,
    normalized,
    parseIssues,
    issues,
    errors: [...parseErrors, ...issueErrors],
  };
}