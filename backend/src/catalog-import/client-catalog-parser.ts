import { parse } from "csv-parse/sync";
import { ClientCatalogRow } from "./client-catalog-row";

/**
 * CSV layer for the client catalog import — parse → coerce into the
 * ClientCatalogRow contract. Purely in-memory: no database reads or writes.
 * Matching/validation are later, separate stages (normalizeRow + validateRow
 * + matchMasterMedicine) and are NOT touched here.
 *
 * CSV-handling guarantees from the phase contract:
 *   - header row expected; CRLF and LF both accepted
 *   - quoted values; commas inside quotes; escaped double quotes
 *   - empty and unknown optional columns/headers are tolerated
 *   - source row numbers preserved (data rows start at line 2; line 1 is the
 *     header)
 *   - structurally malformed CSV throws ClientCatalogParseError — rows are
 *     never silently dropped or fabricated
 */

/** The field set of the ClientCatalogRow contract (all optional). */
export type ClientField = keyof ClientCatalogRow;

/** Error for structurally invalid CSV input (safe; no stack traces). */
export class ClientCatalogParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClientCatalogParseError";
  }
}

/** Per-cell coercion problem discovered while reading a CSV row. */
export interface ClientCatalogParseIssue {
  field: ClientField;
  reason: string;
}

/** One data row read from the CSV, prior to business-rule validation. */
export interface ParsedClientCatalogRow {
  /** 1-based source line number (line 1 is the header row). */
  rowNumber: number;
  /** Original cells exactly as present in the file (column -> text). */
  raw: Partial<Record<ClientField, string>>;
  /** Coerced client row: numbers/booleans materialized, empty cells absent. */
  row: ClientCatalogRow;
  /** Cell-level coercion problems; the row is not importable until none. */
  parseIssues: ClientCatalogParseIssue[];
}

export interface ParsedClientCatalog {
  /** Canonical contract fields present in the header, in file order. */
  headers: ClientField[];
  rows: ParsedClientCatalogRow[];
}

/** Header-name aliases (case/space/underscore insensitive) -> contract field. */
const HEADER_ALIASES: Readonly<Record<string, ClientField>> = {
  clientsku: "clientSku",
  "client sku": "clientSku",
  sku: "clientSku",
  name: "name",
  "product name": "name",
  productname: "name",
  manufacturer: "manufacturerName",
  manufacturername: "manufacturerName",
  "manufacturer name": "manufacturerName",
  brand: "manufacturerName",
  "brand name": "manufacturerName",
  composition: "composition",
  strength: "strength",
  packsize: "packSize",
  "pack size": "packSize",
  pack: "packSize",
  packs: "packSize",
  sellingprice: "sellingPrice",
  "selling price": "sellingPrice",
  price: "sellingPrice",
  discount: "discountPercent",
  discountpercent: "discountPercent",
  "discount percent": "discountPercent",
  "discount %": "discountPercent",
  isactive: "isActive",
  "is active": "isActive",
  active: "isActive",
};

const STRING_FIELDS: ReadonlyArray<ClientField> = [
  "clientSku",
  "name",
  "manufacturerName",
  "composition",
  "strength",
  "packSize",
];

/** Lowercase, collapse underscores/dashes/whitespace, then trim. */
function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface CsvRecordInfo {
  lines: number;
}

interface CsvRecord {
  record: string[];
  info: CsvRecordInfo;
}

/**
 * Parse a client catalog CSV document into contract-shaped rows.
 *
 * @throws ClientCatalogParseError when the file is empty, structurally
 *         malformed, or lacks the required sellingPrice column.
 */
export function parseClientCatalogCsv(input: string): ParsedClientCatalog {
  let records: CsvRecord[];
  try {
    records = parse(input, {
      bom: true,
      columns: false,
      relax_column_count: false,
      skip_empty_lines: true,
      info: true,
    }) as CsvRecord[];
  } catch (err) {
    const detail =
      err instanceof Error && err.message ? err.message : "unknown parse failure";
    throw new ClientCatalogParseError(`Malformed CSV: ${detail}`);
  }

  if (records.length === 0) {
    throw new ClientCatalogParseError("CSV is empty");
  }

  const headerCells = records[0].record;
  const fieldByIndex = new Map<number, ClientField>();
  const seenFields: ClientField[] = [];
  for (let i = 0; i < headerCells.length; i += 1) {
    const field = HEADER_ALIASES[normalizeHeader(headerCells[i] ?? "")];
    if (!field) continue; // unknown columns are ignored
    fieldByIndex.set(i, field);
    if (!seenFields.includes(field)) seenFields.push(field);
  }

  if (!seenFields.includes("sellingPrice")) {
    throw new ClientCatalogParseError(
      "Missing required header column: sellingPrice (accepted headers include sellingPrice, selling price, price)",
    );
  }

  const rows: ParsedClientCatalogRow[] = [];
  for (let r = 1; r < records.length; r += 1) {
    const { record, info } = records[r];
    const raw: Partial<Record<ClientField, string>> = {};
    const row: ClientCatalogRow = {};
    const parseIssues: ClientCatalogParseIssue[] = [];

    for (const [index, field] of Array.from(fieldByIndex.entries())) {
      const cell = record[index] ?? undefined;
      if (cell !== undefined) raw[field] = cell;
      applyCell(field, cell, row, parseIssues);
    }

    rows.push({ rowNumber: info.lines, raw, row, parseIssues });
  }

  return { headers: seenFields, rows };
}

function applyCell(
  field: ClientField,
  cell: string | undefined,
  row: ClientCatalogRow,
  issues: ClientCatalogParseIssue[],
): void {
  const text = cell?.trim() ?? "";

  if (STRING_FIELDS.includes(field)) {
    // Whitespace-only cells are treated as absent; the original text stays
    // available on `raw`.
    if (cell !== undefined && text !== "") {
      (row as Record<string, unknown>)[field] = cell;
    }
    return;
  }

  if (text === "") return; // empty optional numeric/boolean cell -> absent

  if (field === "sellingPrice" || field === "discountPercent") {
    const value = Number(text);
    if (!Number.isFinite(value)) {
      issues.push({
        field,
        reason:
          field === "sellingPrice"
            ? "Selling price must be a number"
            : "Discount must be a number",
      });
      return;
    }
    if (field === "sellingPrice") row.sellingPrice = value;
    else row.discountPercent = value;
    return;
  }

  // isActive
  const lowered = text.toLowerCase();
  if (["true", "1", "yes"].includes(lowered)) row.isActive = true;
  else if (["false", "0", "no"].includes(lowered)) row.isActive = false;
  else
    issues.push({
      field: "isActive",
      reason: "isActive must be true/false (or 1/0)",
    });
}