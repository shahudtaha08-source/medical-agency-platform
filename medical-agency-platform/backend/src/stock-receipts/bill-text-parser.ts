/**
 * Bill text parser -- PURE, DB-free, deterministic (Phase 6, Phase 2).
 *
 * Turns the plain TEXT of a supplier / purchase bill into the structured
 * `BillExtraction` contract (see bill-ocr.types.ts). This module is the actual
 * "extraction" work of the workflow and it is completely independent of WHICH
 * engine produced the text: a real OCR engine, a digital PDF's text layer, a
 * copied WhatsApp forward, or the included demo bill all flow through here and
 * behave identically. That is what makes the OCR provider swappable.
 *
 * THREE PARSING STRATEGIES, applied per line, strongest evidence first:
 *
 *   1. LABELLED ROW   "Dolo 650 | Qty: 100 | Batch: A123 | Exp: 05/28 | ..."
 *      Key/value labels are read directly. Highest confidence.
 *
 *   2. COLUMN MAPPED  A recognised column-header row is found once and its
 *      column order is then applied to the following rows. Works for the
 *      pipe/tab/multi-space tables most Indian pharma invoices actually use.
 *
 *   3. POSITIONAL     No header. The row is split, the leading serial number
 *      is dropped, the alphabetic leading cells become the product name and the
 *      trailing numeric cells are mapped by a documented count-based table.
 *      Lowest confidence, and always reviewable.
 *
 * NOTHING IS EVER GUESSED INTO EXISTENCE. A value that cannot be read is left
 * `null`. A date written as "05/28" is normalised to the last day of that month
 * (the universal pharmacy convention for month/year expiries) and its
 * confidence is LOWERED to reflect that inference. The original text always
 * survives on the `extracted*` columns.
 *
 * CONFIDENCE: 0..1 per field, purely mechanical --
 *   0.98 labelled value      0.95 header-mapped column
 *   0.80 keyword scan        0.75 positional fallback
 *   0.70 month/year -> end-of-month, keyword-only supplier name
 * A missing confidence is never treated as "high" by the caller.
 */

import type {
  BillExtraction,
  ExtractedBillHeader,
  ExtractedBillLine,
} from "./bill-ocr.types";

/** Confidence levels -- single source of truth for the constants below. */
const CONF = {
  labelled: 0.98,
  columnMapped: 0.95,
  keywordScan: 0.8,
  positional: 0.75,
  inferredDate: 0.7,
  keywordSupplier: 0.7,
} as const;

type FieldKey =
  | "sno"
  | "product"
  | "batch"
  | "expiry"
  | "mfg"
  | "qty"
  | "free"
  | "mrp"
  | "rate"
  | "selling"
  | "disc"
  | "tax"
  | "taxAmount"
  | "amount";

/** Lines that are page furniture, not data. */
const NOISE_LINE =
  /^(page\s*\d+\s*(of\s*\d+)?|thank\s*you|for\s+your\s+reference|received\s*in\s*good\s*condition|signature| authorised|authorized|subject\s*:|terms|page\s*total|carried\s*forward|grand\s*total\s*$|-{3,}|={3,}|\*{3,}|\.{4,})$/i;

/** Header text that is never a supplier name. */
const NON_NAME_LINE =
  /^\s*(tax\s*invoice|invoice|bill|gst\s*invoice|sales?\s*invoice|purchase\s*(invoice|bill)|delivery\s*challan|proforma|quotation|statement\s*of\s*account|debit\s*note|credit\s*note|date|invoice\s*(no|number|date)|supplier|vendor|gstin|gst\s*number|ph[:.]?|mobile|tel|email|address|total|page|summary|dear|balance|amount|no\.?)\b/i;

/**
 * A GSTIN, in the official 15-character shape:
 *   2 digits (state code) + 5 letters (PAN) + 4 digits (entity)
 *   + 1 letter (entity number) + 1 digit + the fixed letter "Z" + 1 alnum.
 * The boundaries are explicit so a longer alphanumeric run (a batch code that
 * happens to start with digits) is not silently truncated into a fake GSTIN.
 */
const GSTIN_RE = /\b(\d{2}[A-Za-z]{5}\d{4}[A-Za-z]\dZ[A-Za-z\d])\b/;

/** Trailing token that is only ever a serial number, not a batch. */
const BATCH_SHAPE = /^[A-Za-z]{0,4}[-/_]?\d{2,6}[A-Za-z]?$/;

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/** Map one column-header cell to a semantic field, most specific first. */
function classifyColumnHeader(cell: string): FieldKey | null {
  const h = cell.toLowerCase().replace(/[.\s]+/g, " ").trim();
  if (!h) return null;

  if (/^(s\s*no|sr\s*no|sl\s*no|serial|sr)\b/.test(h)) return "sno";
  if (/(batch|lot)/.test(h)) return "batch";
  if (/(expir|\bexp\b|expiry)/.test(h)) return "expiry";
  if (/(manufactur|\bmfg\b|\bmfd\b)/.test(h)) return "mfg";
  if (/\bfree\b/.test(h)) return "free";
  if (/(product|item|particular|description|medicine|drug|commodity|goods)/.test(h)) return "product";
  if (/(tax\s*(amt|amount|value)|gst\s*(amt|amount|value)|v\s*at\s*amt)/.test(h)) return "taxAmount";
  if (/(sale\s*rate|selling\s*rate|retail\s*rate|mrp\s*sale|our\s*rate)/.test(h)) return "selling";
  if (/\bptr\b|purchase\s*rate|buy\s*rate|unit\s*(rate|price)|trade\s*rate|purchase\s*price|^rate/.test(h)) return "rate";
  if (/\bmrp\b|m\.r\.p|retail\s*price/.test(h)) return "mrp";
  if (/(disc|discount|less)/.test(h)) return "disc";
  if (/(amount|total|\bamt\b|net\s*value|line\s*value)/.test(h)) return "amount";
  if (/\b(gst|vat|igst|cgst|sgst|cess|tax)\b/.test(h)) return "tax";
  if (/(qty|quantity|\bnos\b|units?|packs?)/.test(h)) return "qty";
  return null;
}

/**
 * Recognise a line as a column-header row (2+ known columns, including a
 * product column, and no data). The array is positional: a `null` entry is a
 * column whose heading was not recognised and which is therefore ignored.
 */
function readColumnHeader(cells: string[]): (FieldKey | null)[] | null {
  const keys = cells.map(classifyColumnHeader);
  const known = keys.filter((k): k is FieldKey => k !== null);
  if (known.length < 2 || !known.includes("product")) return null;
  return keys;
}

/**
 * Split a line into cells. Prefers an explicit `|` delimiter, then tab, then
 * runs of 2+ spaces -- the three shapes supplier bills actually arrive in.
 */
function splitCells(line: string): string[] {
  let cells: string[];
  if (line.includes("|")) {
    cells = line.split("|");
  } else if (line.includes("\t")) {
    cells = line.split("\t");
  } else {
    cells = line.split(/\s{2,}/);
  }
  return cells.map((c) => c.trim());
}

/**
 * Parse money that may be `1234.56`, `1,234.56`, `1.234,56`, `1,234` or a
 * currency symbol followed by a space (`$ 1 234.56`, `INR 1234`).
 */
function parseMoney(raw: string | undefined): number | null {
  if (raw == null) return null;
  let s = raw
    .replace(/[\u20b9\u00a3\u20ac$]/g, "")
    .replace(/\b(?:inr|rs\.?|rupees)\b/gi, "")
    .replace(/\s+/g, "")
    .trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s);
  s = s.replace(/[()]/g, "");
  if (!/^[\d.,/-]+$/.test(s)) return null;

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    // Whichever separator comes last is the decimal separator.
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma > -1) {
    // "1,234" / "1,23,456" grouping vs "12,50" decimal -- both occur.
    const tail = s.length - lastComma - 1;
    s = tail === 3 ? s.replace(/,/g, "") : s.replace(",", ".");
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** Parse an integer quantity, tolerating "1,200" and "100.00". */
function parseQuantity(raw: string | undefined): number | null {
  const n = parseMoney(raw);
  if (n == null) return null;
  const i = Math.round(n);
  return Number.isFinite(i) ? i : null;
}

/** Expand a 2-digit year to a 4-digit one (pivot 70, so 70-99 -> 19xx). */
function expandYear(year: number): number {
  if (year >= 100) return year;
  return year >= 70 ? 1900 + year : 2000 + year;
}

export type ParsedDate = { iso: string; confidence: number };

function isoOf(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > lastDay) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function lastDayIso(year: number, month: number): string | null {
  if (month < 1 || month > 12) return null;
  return isoOf(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate());
}

/**
 * Normalise a printed date to `YYYY-MM-DD`.
 *
 * Accepted: `dd/mm/yyyy`, `dd-mm-yyyy`, `dd.mm.yyyy`, `yyyy-mm-dd`,
 * `mm/yyyy`, `mm/yy`, `mmm-yy` / `mmm/yy` ("MAY-28"), and bare `mm/yy`.
 *
 * A month/year-only value resolves to the LAST DAY of that month -- the
 * universal pharmacy convention for an expiry -- and returns a LOWERED
 * confidence so the reviewer sees the value was inferred, not read.
 */
export function normalizeDate(raw: string | undefined): ParsedDate | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD (unambiguous -- never inverted)
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    const value = isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return value ? { iso: value, confidence: 0.95 } : null;
  }

  // D / MMM / YY  e.g. "15 MAY 28", "15-MAY-2028"
  const dmyNamed = s.match(/^(\d{1,2})[\s\-/]*([A-Za-z]{3,9})[\s\-/]*(\d{2,4})$/);
  if (dmyNamed) {
    const month = MONTHS[dmyNamed[2].toLowerCase()];
    const year = expandYear(Number(dmyNamed[3]));
    if (month) {
      const value = isoOf(year, month, Number(dmyNamed[1]));
      if (value) return { iso: value, confidence: 0.9 };
    }
  }

  // D / M / Y  e.g. 28/09/2026  (the Indian convention: day first)
  const dmy = s.match(/^(\d{1,2})[\s\-/.]+(\d{1,2})[\s\-/.]+(\d{2,4})$/);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    const year = expandYear(Number(dmy[3]));
    // Prefer day-first; if the first part cannot be a day it must be
    // month-first (e.g. "09-28" is 28 September). Resolved deterministically.
    if (a >= 1 && a <= 31) {
      const value = isoOf(year, b, a);
      if (value) return { iso: value, confidence: 0.9 };
    }
    if (b >= 1 && b <= 31) {
      const value = isoOf(year, a, b);
      if (value) return { iso: value, confidence: 0.9 };
    }
    return null;
  }

  // MMM / Y  e.g. MAY-28, Dec 2027 -> last day of that month
  const myNamed = s.match(/^([A-Za-z]{3,9})[\s\-/]*(\d{2,4})$/);
  if (myNamed) {
    const month = MONTHS[myNamed[1].toLowerCase()];
    if (month) {
      const value = lastDayIso(expandYear(Number(myNamed[2])), month);
      if (value) return { iso: value, confidence: CONF.inferredDate };
    }
    return null;
  }

  // M / Y  e.g. 05/28, 05/2028 -> last day of that month
  const myNumeric = s.match(/^(\d{1,2})[\s\-/.]+(\d{2,4})$/);
  if (myNumeric) {
    const value = lastDayIso(expandYear(Number(myNumeric[2])), Number(myNumeric[1]));
    if (value) return { iso: value, confidence: CONF.inferredDate };
  }

  return null;
}

type LineFields = {
  /** The exact source text this line was read from, kept for the reviewer. */
  rawLine?: string;
  productName?: string;
  quantity?: number | null;
  freeQuantity?: number | null;
  batchNumber?: string | null;
  mfgDate?: string | null;
  expiryDate?: string | null;
  mrp?: number | null;
  purchaseRate?: number | null;
  sellingPrice?: number | null;
  discountPercent?: number | null;
  taxRate?: number | null;
  taxAmount?: number | null;
  lineTotal?: number | null;
};

type LineFieldsWithConfidence = LineFields & { confidence: Record<string, number> };

/** Assignment of one raw cell to a field, recording how it was obtained. */
function assign(
  target: LineFieldsWithConfidence,
  field: FieldKey,
  raw: string,
  confidence: number,
) {
  const cell = raw.trim();
  if (!cell || cell === "-") return;

  const setNum = (key: keyof LineFields, value: number | null) => {
    if (value == null) return;
    (target as Record<string, unknown>)[key as string] = value;
    target.confidence[key as string] = confidence;
  };
  const setText = (key: keyof LineFields, value: string | null) => {
    if (!value) return;
    (target as Record<string, unknown>)[key as string] = value;
    target.confidence[key as string] = confidence;
  };
  const setDate = (key: "mfgDate" | "expiryDate") => {
    const parsed = normalizeDate(cell);
    if (!parsed) return;
    setText(key, parsed.iso);
    target.confidence[key] = Math.min(confidence, parsed.confidence);
  };

  switch (field) {
    case "sno":
      return;
    case "product":
      setText("productName", cell);
      return;
    case "batch":
      setText("batchNumber", cell);
      return;
    case "mfg":
      setDate("mfgDate");
      return;
    case "expiry":
      setDate("expiryDate");
      return;
    case "qty":
      setNum("quantity", parseQuantity(cell));
      return;
    case "free":
      setNum("freeQuantity", parseQuantity(cell) ?? 0);
      return;
    case "mrp":
      setNum("mrp", parseMoney(cell));
      return;
    case "rate":
      setNum("purchaseRate", parseMoney(cell));
      return;
    case "selling":
      setNum("sellingPrice", parseMoney(cell));
      return;
    case "disc":
      setNum("discountPercent", parseMoney(cell));
      return;
    case "tax":
      setNum("taxRate", parseMoney(cell));
      return;
    case "taxAmount":
      setNum("taxAmount", parseMoney(cell));
      return;
    case "amount":
      setNum("lineTotal", parseMoney(cell));
      return;
  }
}

/**
 * Positional fallback (strategy 3). Trailing numeric cells are mapped by
 * count, from a fixed table. Deliberately conservative: a row whose shape is
 * not recognised keeps only the product name and whatever is unambiguous.
 */
function assignPositional(cells: string[], target: LineFieldsWithConfidence) {
  const working = [...cells];

  // Drop a leading bare serial number.
  if (working.length > 1 && /^\d{1,3}$/.test(working[0].trim())) {
    working.shift();
  }

  // Product name = the leading run of cells that contain a letter. The run
  // stops at a short alphanumeric cell (e.g. "A4401") once a name has already
  // been collected, because in a headerless row that cell is a lot code, not
  // more of the medicine's name.
  const nameCells: string[] = [];
  while (working.length > 0) {
    const cell = working[0].trim();
    if (!/[A-Za-z]/.test(cell)) break;
    const looksLikeBatch =
      nameCells.length > 0 && BATCH_SHAPE.test(cell) && /\d/.test(cell);
    if (looksLikeBatch && working.length > 1) break;
    nameCells.push(working.shift()!.trim());
  }
  if (nameCells.length > 0) {
    target.productName = nameCells.join(" ");
    target.confidence.productName = CONF.positional;
  }

  // Walk the remaining cells. A date-shaped cell is an expiry (or an mfg date
  // once an expiry is already known); a lone alphanumeric cell is a batch
  // number; anything else is ignored rather than guessed at.
  const numerics: string[] = [];
  let dateSeen = false;
  for (const cell of working) {
    const trimmed = cell.trim();
    if (!trimmed || trimmed === "-") continue;

    if (/^[\d.,()]+$/.test(trimmed)) {
      numerics.push(trimmed);
      continue;
    }

    const asDate = normalizeDate(trimmed);
    if (asDate) {
      // A cell that reads as a date is a date, never a batch number -- unless
      // a batch number is still missing, in which case the cell is more likely
      // to be a lot code such as "A4401" (which never parses as a date).
      if (!target.batchNumber && BATCH_SHAPE.test(trimmed)) {
        target.batchNumber = trimmed;
        target.confidence.batchNumber = CONF.positional;
        continue;
      }
      if (!target.expiryDate && !dateSeen) {
        target.expiryDate = asDate.iso;
        target.confidence.expiryDate = Math.min(CONF.positional, asDate.confidence);
        dateSeen = true;
      }
      continue;
    }

    if (!target.batchNumber && BATCH_SHAPE.test(trimmed)) {
      target.batchNumber = trimmed;
      target.confidence.batchNumber = CONF.positional;
    }
  }

  // count -> [qty, free?, mrp, rate, taxRate?, amount]
  const tail: Record<number, FieldKey[]> = {
    2: ["qty", "amount"],
    3: ["qty", "rate", "amount"],
    4: ["qty", "mrp", "rate", "amount"],
    5: ["qty", "mrp", "rate", "tax", "amount"],
    6: ["qty", "free", "mrp", "rate", "tax", "amount"],
  };
  const mapping = tail[numerics.length];
  if (!mapping) {
    // Unrecognised shape -- take only the two values that are always safe:
    // quantity is never the last cell, and the last cell is the line total.
    if (numerics.length >= 1) {
      assign(target, "amount", numerics[numerics.length - 1], CONF.positional);
    }
    if (numerics.length >= 2) {
      assign(target, "qty", numerics[0], CONF.positional);
    }
    return;
  }
  numerics.forEach((value, index) => {
    const field = mapping[index];
    if (field) assign(target, field, value, CONF.positional);
  });
}

const LABEL_RE =
  /(^|[\s|,;])(qty|quantity|nos|batch|batch\s*no|exp|expiry|mfg|mfd|mrp|rate|purchase\s*rate|sale\s*rate|selling|retail|disc|discount|gst|igst|cgst|sgst|tax|amt|amount|total|free)(?:\s*[:=]\s*|\s+)([^\s|,;]+)/gi;

/** Strategy 1: read `Label: value` pairs out of a single line. */
function readLabelledLine(
  line: string,
): { partial: LineFieldsWithConfidence; labelledCount: number } | null {
  const partial: LineFieldsWithConfidence = { confidence: {} };
  let labelledCount = 0;
  // The product name is whatever precedes the FIRST label, so the start of the
  // first accepted label is what bounds it.
  let firstLabelStart: number | null = null;
  LABEL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LABEL_RE.exec(line)) !== null) {
    const label = match[2].toLowerCase().replace(/\s+/g, " ");
    const value = match[3];
    const field = classifyColumnHeader(label === "batch no" ? "batch" : label);
    if (field && field !== "sno" && field !== "product") {
      assign(partial, field, value, CONF.labelled);
      labelledCount += 1;
      if (firstLabelStart === null) firstLabelStart = match.index;
    }
  }
  if (labelledCount === 0 || firstLabelStart === null) return null;

  const namePart = line.slice(0, firstLabelStart).replace(/[|,:;\s-]+$/, "").trim();
  // A leading "Qty"-free fragment is the product name; drop a bare serial.
  const cleaned = namePart.replace(/^\d{1,3}[.)\s]+/, "").trim();
  if (cleaned && /[A-Za-z]/.test(cleaned)) {
    partial.productName = cleaned;
    partial.confidence.productName = CONF.labelled;
  }
  return { partial, labelledCount };
}

const KEYWORD_VALUE: Array<[RegExp, (m: RegExpMatchArray) => string | null]> = [
  // Invoice number. `inv(?![a-z])` stops the short form from matching the
  // START of the word "Invoice" (which would otherwise capture "OICE"), and a
  // real delimiter is required between the label and the value so a bare
  // "TAX INVOICE" heading can never be read as an invoice number.
  [
    /\b(?:invoice|inv(?![a-z]))\.?\s*(?:no\.?|number|#)\s*[:.\-]?\s*([A-Za-z0-9][A-Za-z0-9\/\-]{0,30})/i,
    (m) => m[1],
  ],
  [
    /\b(?:invoice|inv(?![a-z]))\.?\s*[:.\-]\s*([A-Za-z0-9][A-Za-z0-9\/\-]{0,30})/i,
    (m) => m[1],
  ],
  [
    /\b(?:invoice|inv(?![a-z])|bill)\s*date\s*[:.\-]?\s*([0-9]{1,4}[\s\-/.A-Za-z]{2,12})/i,
    (m) => m[1],
  ],
  [/\bdate\s*[:.\-]\s*([0-9]{1,4}[\s\-/.A-Za-z]{2,12})/i, (m) => m[1]],
];

/** A money token as it is printed: 1,234.56 / 1.234,56 / 1234 */
const MONEY_TOKEN = "([\\d][\\d.,]*)";

/**
 * Total labels, each with the money token that MUST follow it. Matching the
 * number as part of the same expression is what makes this reliable -- a bare
 * `test` cannot then tell the label apart from the figures printed after it.
 * Ordered most-specific first so "Total GST" is never read as "Total".
 */
const TOTAL_PATTERNS: Array<{
  key: "subtotal" | "taxTotal" | "grandTotal";
  re: RegExp;
}> = [
  {
    key: "grandTotal",
    re: new RegExp(
      `\\b(?:grand\\s*total|net\\s*amount|invoice\\s*total|total\\s*amount|amount\\s*payable|total\\s*payable|payable)\\b[^\\d-]*${MONEY_TOKEN}\\s*$`,
      "i",
    ),
  },
  {
    key: "taxTotal",
    re: new RegExp(
      `\\b(?:total\\s*(?:gst|vat|igst|tax|cess)|(?:gst|vat|igst|cgst\\s*\\+?\\s*sgst|cess|tax)\\s*(?:amt|amount|total))\\b[^\\d-]*${MONEY_TOKEN}\\s*$`,
      "i",
    ),
  },
  {
    key: "subtotal",
    re: new RegExp(
      `\\b(?:sub\\s*-?\\s*total|total\\s*\\(?basic\\)?|taxable\\s*value|net\\s*value|total|sum)\\b[^\\d-]*${MONEY_TOKEN}\\s*$`,
      "i",
    ),
  },
];

function parseTotals(
  lines: string[],
): Pick<BillExtraction, "subtotal" | "taxTotal" | "grandTotal"> {
  const out: Pick<BillExtraction, "subtotal" | "taxTotal" | "grandTotal"> = {
    subtotal: null,
    taxTotal: null,
    grandTotal: null,
  };
  for (const line of lines) {
    // The first (most specific) label on a line wins, so a "Total GST" line is
    // never read as the plain "Total" subtotal.
    for (const { key, re } of TOTAL_PATTERNS) {
      if (out[key] !== null) continue;
      const m = line.match(re);
      if (!m) continue;
      const value = parseMoney(m[1]);
      if (value != null) {
        out[key] = value;
        break;
      }
    }
  }
  return out;
}

function parseHeader(lines: string[]): ExtractedBillHeader {
  const header: ExtractedBillHeader = {};
  const whole = lines.join("\n");

  const gstin = whole.match(GSTIN_RE);
  if (gstin) header.supplierGstin = gstin[1].toUpperCase();

  for (const line of lines) {
    for (const [re, pick] of KEYWORD_VALUE) {
      const m = line.match(re);
      const value = m ? pick(m) : null;
      if (!value) continue;
      const isDate = /date/i.test(re.source);
      if (isDate) {
        if (!header.invoiceDate) header.invoiceDate = value.trim();
      } else if (!header.invoiceNumber) {
        header.invoiceNumber = value.trim();
      }
    }
    if (header.invoiceNumber && header.invoiceDate) break;
  }

  // Supplier name: an explicit label first, then a title line, then the first
  // plausible text line. Nothing is ever invented here.
  for (const line of lines) {
    const labelled = line.match(
      /^\s*(supplier|vendor|from|sold\s*by|received\s*from)\s*[:\-]\s*(.+)$/i,
    );
    if (labelled) {
      const value = labelled[2].replace(/\b(gstin|gst)\b.*$/i, "").trim();
      if (value.length >= 2) {
        header.supplierName = value;
        break;
      }
    }
    const ms = line.match(/\bM\/?s\.?\s+(.{2,80})$/i);
    if (ms && !NON_NAME_LINE.test(ms[1].trim())) {
      header.supplierName = ms[1].replace(/\b(gstin|gst)\b.*$/i, "").trim();
      break;
    }
  }
  if (!header.supplierName) {
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length < 3 || trimmed.length > 80) continue;
      if (NON_NAME_LINE.test(trimmed)) continue;
      if (/^[\d.,\-/|:\s]+$/.test(trimmed)) continue;
      if (GSTIN_RE.test(trimmed) && trimmed.replace(GSTIN_RE, "").trim().length < 3) continue;
      if (!/[A-Za-z]{2,}/.test(trimmed)) continue;
      header.supplierName = trimmed;
      break;
    }
  }

  const addressLine = lines.find((l) => /^\s*(address|addr)\b\s*[:\-]/i.test(l));
  if (addressLine) {
    header.supplierAddress = addressLine.replace(/^\s*addr(?:ess)?\b\s*[:\-]\s*/i, "").trim();
  }
  return header;
}

/** Mean of the line-level confidences, or null when none were reported. */
function meanConfidence(lines: ExtractedBillLine[]): number | null {
  const values: number[] = [];
  for (const line of lines) {
    if (!line.confidence) continue;
    const numbers = Object.values(line.confidence).filter((n) => Number.isFinite(n));
    if (numbers.length > 0) values.push(numbers.reduce((a, b) => a + b, 0) / numbers.length);
  }
  if (values.length === 0) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.round(mean * 100000) / 100000;
}

const MONTH_YEAR_RE = /^\d{1,2}[\s\-/.]+\d{2,4}$/;

/**
 * Every field an extracted line can carry, in the order the review screen
 * shows them. Emitting all of them -- explicitly `null` when the parser could
 * not read one -- gives the API a STABLE shape, so the frontend never has to
 * tell `undefined` apart from `null` and a reviewer always sees a visible
 * "missing" marker instead of a silently blank field.
 */
const LINE_FIELDS = [
  "productName",
  "quantity",
  "freeQuantity",
  "batchNumber",
  "mfgDate",
  "expiryDate",
  "mrp",
  "purchaseRate",
  "sellingPrice",
  "discountPercent",
  "taxRate",
  "taxAmount",
  "lineTotal",
] as const;

function finalizeLine(partial: LineFieldsWithConfidence): ExtractedBillLine {
  const line: Record<string, unknown> = { rawLine: partial.rawLine ?? "" };
  for (const field of LINE_FIELDS) {
    line[field] = partial[field] ?? null;
  }
  line.confidence = partial.confidence;
  return line as unknown as ExtractedBillLine;
}

/**
 * Parse the text of a supplier bill.
 *
 * Returns a `BillExtraction` where every field is best-effort and NONE of it
 * is trusted: the caller stores it in the `extracted*` columns only.
 */
export function parseBillText(text: string): BillExtraction {
  const rawText = typeof text === "string" ? text : "";
  const lines = rawText
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim().length > 0);

  const header = parseHeader(lines);
  const extracted: ExtractedBillLine[] = [];
  let columnMap: (FieldKey | null)[] | null = null;
  let sawPageTotal = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/page\s*total/i.test(trimmed)) {
      sawPageTotal = true;
      continue;
    }
    if (NOISE_LINE.test(trimmed)) continue;

    const labelled = readLabelledLine(trimmed);
    if (labelled) {
      const { partial, labelledCount } = labelled;
      if (labelledCount >= 2 && partial.productName) {
        extracted.push(finalizeLine({ ...partial, rawLine: trimmed }));
        continue;
      }
    }

    const cells = splitCells(trimmed);
    if (cells.length === 0) continue;

    if (!columnMap) {
      const candidate = readColumnHeader(cells);
      if (candidate) {
        columnMap = candidate;
        continue;
      }
    }

    if (columnMap) {
      const partial: LineFieldsWithConfidence = { confidence: {} };
      let named = false;
      cells.forEach((cell, index) => {
        const field = columnMap![index];
        if (!field) return;
        if (field !== "sno" && field !== null) named = true;
        assign(partial, field, cell, CONF.columnMapped);
      });
      if (named && partial.productName && (partial.quantity != null || partial.lineTotal != null)) {
        extracted.push(finalizeLine({ ...partial, rawLine: trimmed }));
        continue;
      }
      // Not a data row under this header (e.g. a blank or wrapped cell):
      // fall through so it can still be tried positionally.
    }

    const positional: LineFieldsWithConfidence = { confidence: {} };
    assignPositional(cells, positional);
    if (positional.productName && (positional.quantity != null || positional.lineTotal != null)) {
      extracted.push(finalizeLine({ ...positional, rawLine: trimmed }));
    }
  }

  // Drop anything whose "name" is not actually a name -- a stray total, a
  // bare month/year, a page number.
  const medicineLines = extracted.filter(
    (l) =>
      l.productName &&
      /[A-Za-z]/.test(l.productName) &&
      !MONTH_YEAR_RE.test(l.productName.trim()),
  );

  return {
    header,
    lines: medicineLines,
    rawText,
    ...parseTotals(lines),
    confidence: meanConfidence(medicineLines),
    meta: { columnMapped: columnMap !== null, sawPageTotal },
  };
}
