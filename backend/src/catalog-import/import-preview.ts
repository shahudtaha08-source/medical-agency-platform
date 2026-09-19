import {
  ClientCatalogRow,
  MatchStatus,
  NormalizedClientRow,
  normalizeRow,
} from "./client-catalog-row";
import {
  ClientCatalogParseIssue,
  ParsedClientCatalog,
  ParsedClientCatalogRow,
} from "./client-catalog-parser";
import {
  MatchCandidateRef,
  MatchResult,
} from "./match-master-medicine";
import { RowIssue, validateRow } from "./row-validation";

/**
 * DB-free preview assembly: parse -> normalize -> validate -> match metadata.
 * buildImportPreview itself makes no database calls and does not run the
 * matching engine; the service layer attaches per-row match results via
 * toClientCatalogPreviewMatch after read-only candidate lookup.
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
  /**
   * Master matching outcome. Set only by the matching preview pipeline;
   * invalid rows keep this null and are never matched.
   */
  match: ClientCatalogPreviewMatch | null;
}

/** Safe master-matching outcome attached to an importable preview row. */
export interface ClientCatalogPreviewMatch {
  status: MatchStatus;
  /** Set only when status = MATCHED. */
  medicineId: number | null;
  /** Matched master medicine name (review info; MATCHED only). */
  medicineName: string | null;
  /** Matched master manufacturer name (review info; MATCHED only). */
  manufacturerName: string | null;
  /** Matched master pack size (review info; MATCHED only). */
  packSizeRaw: string | null;
  /** Tier that produced the decision (1–5; 0 when no candidates). */
  tier: number;
  /** Safe, human-readable reason. Never a stack trace. */
  reason: string;
  /** Candidate masters — the pick for MATCHED, the options for AMBIGUOUS. */
  candidates: MatchCandidateRef[];
}

export interface ClientCatalogImportResult {
  headers: (keyof ClientCatalogRow)[];
  totalRows: number;
  validRows: number;
  invalidRows: number;
  rows: ClientCatalogPreviewRow[];
  errors: ClientCatalogRowError[];
}

/**
 * Full preview (base fields + match summary counts). Produced by the
 * async matching pipeline on the service layer; backward-compatible with
 * ClientCatalogImportResult, which it extends.
 */
export interface MatchedClientCatalogImportResult
  extends ClientCatalogImportResult {
  matchedRows: number;
  unmatchedRows: number;
  ambiguousRows: number;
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
    // Pure preview performs no matching — the matching pipeline replaces
    // this with the actual Master Medicine outcome for importable rows.
    match: null,
  };
}

/** Map a pure matcher result into the safe outer preview shape. */
export function toClientCatalogPreviewMatch(
  result: MatchResult,
): ClientCatalogPreviewMatch {
  const chosen = result.status === "MATCHED" ? result.candidates[0] ?? null : null;
  return {
    status: result.status,
    medicineId: chosen?.medicineId ?? null,
    medicineName: chosen?.name ?? null,
    manufacturerName: chosen?.manufacturerName ?? null,
    packSizeRaw: chosen?.packSizeRaw ?? null,
    tier: result.tier,
    reason: result.reason,
    candidates: result.candidates,
  };
}