/**
 * Deterministic shared contract for the phase-5.10 financial PDF (Phase 5.10).
 *
 * The RENDERER is a pure consumer of already-flattened DISPLAY strings. The
 * owning service (invoice.service / credit-notes.service) is the ONLY place
 * that reads money, rates, dates, addresses or totals and turns them into the
 * final cell text using pdfkit-independent pure helpers. Consequently:
 *
 *  1. The renderer NEVER performs arithmetic, tax lookup, DB access or clock
 *     reads; it cannot recompute a total or invent a value.
 *  2. The renderer NEVER reformats: the strings it draws are exactly the ones
 *     the service produced from the IMMUTABLE stored rows (money already
 *     "23,459.00"; percent already "18"; date already "23 Sep 2026").
 *  3. Rendering the same frozen document twice yields two byte-identical PDF
 *     buffers (asserted in the specs via Buffer.compare).
 */

/** Alignment used in a table cell / meta value / totals value. */
export type Align = "left" | "center" | "right";

/** One table column: header text + fixed width (in A4 points). */
export interface ColumnSpec {
  header: string;
  width: number;
  align?: Align;
}

/** One table row: already-formatted cells + optional smaller sub-line. */
export interface RowSpec {
  cells: (string | null)[];
  sub?: string | null;
}

/** Small label/value pair used in the meta strip and the totals block. */
export interface PairSpec {
  label: string;
  value: string;
}

/** A titled block of preformatted lines (seller / buyer / place-of-sale). */
export interface BlockSpec {
  title: string;
  lines: string[];
}

/**
 * The entire flattened, display-only document given to the renderer. Every
 * string is ASCII-safe renderable text and every number-like cell is already
 * formatted; see the three rules in the header.
 */
export interface PdfDocumentData {
  title: string;
  subtitle: string;
  documentNumberLabel: string;
  documentNumber: string;
  documentDateLabel: string;
  documentDate: Date;
  meta: PairSpec[];
  seller: BlockSpec;
  buyer: BlockSpec;
  pos: BlockSpec;
  columns: ColumnSpec[];
  rows: RowSpec[];
  totals: PairSpec[];
  grandTotalLabel: string;
  grandTotal: string;
  footnote: string;
  footerNote: string;
}