import PDFDocument from "pdfkit";
import {
  PAGE_WIDTH,
  PAGE_HEIGHT,
  MARGIN_LEFT,
  MARGIN_RIGHT,
  MARGIN_TOP,
  BODY_BOTTOM,
  FOOTER_RULE_Y,
  CONTENT_WIDTH,
  FONT,
  FONT_BOLD,
  SIZE_TITLE,
  SIZE_SECTION,
  SIZE_BODY,
  SIZE_META,
  SIZE_TABLE,
  SIZE_FOOTER,
  COLOR_TITLE,
  COLOR_TEXT,
  COLOR_MUTED,
  COLOR_RULE,
  COLOR_ACCENT,
  COLOR_HEADER_BG,
} from "./pdf-tokens";
import { PdfDocumentData, ColumnSpec, RowSpec, PairSpec, BlockSpec, Align } from "./pdf-types";
import { safeAscii, toFileFragment, docInfoAscii, formatDate } from "./pdf-format";

/**
 * Phase 5.10 — deterministic multi-page financial PDF renderer.
 *
 * This module is the ONLY place that turns a frozen PdfDocumentData into a
 * PDF. It is a pure consumer of already-flattened DISPLAY strings (see
 * pdf-types.ts): it never reads the database, providers, tax tables, or the
 * clock; it never recomputes an amount; it never mutates anything. It draws
 * exactly what it is handed — money cells are already "25,592.50", the grand
 * total is already the STORED total, seller/buyer/POS lines are already the
 * stored lines.
 *
 * Pagination is deliberately simple: paragraphs break as a unit, the line-item
 * table repeats its header band on every continuation page, and the totals
 * block breaks ONLY as a single unit. Every page footer carries the frozen
 * footer note plus "Page X of Y" (resolved via bufferedPageRange once the
 * final page count is known).
 */

export interface PdfRenderOutput {
  buffer: Buffer;
  pageCount: number;
  fileFragment: string;
}

interface Arena {
  doc: PDFKit.PDFDocument;
  data: PdfDocumentData;
  y: number;
  inTable: boolean;
}

type PdfDocumentConstructor = new (options?: PDFKit.PDFDocumentOptions) => PDFKit.PDFDocument;

// @types/pdfkit types `require("pdfkit")` as an *instance* value, but the real
// module.exports IS the PDFDocument constructor. The runtime shape wins — this
// cast is required to construct documents at all.
const CreateDocument = PDFDocument as unknown as PdfDocumentConstructor;

function textHeight(doc: PDFKit.PDFDocument, text: string, width: number): number {
  return doc.heightOfString(text, { width, lineGap: 0.6 });
}

/** Horizontal rule across the content area. */
function rule(doc: PDFKit.PDFDocument, x: number, y: number, width: number): void {
  doc
    .moveTo(x, y)
    .lineTo(x + width, y)
    .lineWidth(0.8)
    .strokeColor(COLOR_RULE)
    .stroke();
}

/** Break to a new page when `needed` points no longer fit above the footer. */
function ensureSpace(arena: Arena, needed: number, repeatTableHeader: boolean): void {
  if (arena.y + needed > BODY_BOTTOM) {
    arena.doc.addPage();
    arena.y = MARGIN_TOP;
    if (repeatTableHeader && arena.inTable) {
      drawTableHeaderBand(arena);
    }
  }
}

// ---------------------------------------------------------------------------
// Title, number/date, meta strip
// ---------------------------------------------------------------------------

function drawTitleBlock(arena: Arena): void {
  const { doc, data } = arena;

  doc.font(FONT_BOLD).fontSize(SIZE_TITLE).fillColor(COLOR_TITLE).text(data.title, MARGIN_LEFT, arena.y, { width: CONTENT_WIDTH });
  const titleH = doc.heightOfString(data.title, { width: CONTENT_WIDTH });
  arena.y += titleH + 2;

  doc
    .font(FONT)
    .fontSize(SIZE_SECTION)
    .fillColor(COLOR_MUTED)
    .text(data.subtitle, MARGIN_LEFT, arena.y, { width: CONTENT_WIDTH });
  const subtitleH = doc.heightOfString(data.subtitle, { width: CONTENT_WIDTH });
  arena.y += subtitleH + 8;

  // Right-aligned document number + date.
  const rightLabelW = 150;
  const rightX = PAGE_WIDTH - MARGIN_RIGHT - rightLabelW;
  doc.font(FONT).fontSize(SIZE_META).fillColor(COLOR_MUTED);
  doc.text(`${data.documentNumberLabel}:`, rightX, arena.y, { width: rightLabelW, align: "right" });
  const numLabelH = doc.heightOfString(`${data.documentNumberLabel}:`, { width: rightLabelW });
  doc
    .font(FONT_BOLD)
    .fontSize(SIZE_BODY)
    .fillColor(COLOR_TEXT)
    .text(data.documentNumber, rightX, arena.y + numLabelH + 1, { width: rightLabelW, align: "right" });
  const numH = doc.heightOfString(data.documentNumber, { width: rightLabelW });
  const dateLabelY = arena.y + numLabelH + 1 + numH + 3;
  doc
    .font(FONT)
    .fontSize(SIZE_META)
    .fillColor(COLOR_MUTED)
    .text(`${data.documentDateLabel}:`, rightX, dateLabelY, { width: rightLabelW, align: "right" });
  const dateLabelH = doc.heightOfString(`${data.documentDateLabel}:`, { width: rightLabelW });
  doc
    .font(FONT_BOLD)
    .fontSize(SIZE_BODY)
    .fillColor(COLOR_TEXT)
    .text(formatDate(data.documentDate), rightX, dateLabelY + dateLabelH + 1, { width: rightLabelW, align: "right" });

  arena.y += SIZE_META + SIZE_BODY + 12 + 8;
  rule(doc, MARGIN_LEFT, arena.y, CONTENT_WIDTH);
  arena.y += 8;
}

function drawMetaStrip(arena: Arena): void {
  const { doc, data } = arena;
  if (data.meta.length === 0) return;

  const gap = 14;
  const itemWidth = CONTENT_WIDTH / data.meta.length;
  let maxHeight = 0;

  data.meta.forEach((item: PairSpec, i: number) => {
    const x = MARGIN_LEFT + i * itemWidth;
    doc.font(FONT).fontSize(SIZE_META).fillColor(COLOR_MUTED).text(item.label, x, arena.y, { width: itemWidth - gap });
    const labelH = doc.heightOfString(item.label, { width: itemWidth - gap });
    doc
      .font(FONT_BOLD)
      .fontSize(SIZE_BODY)
      .fillColor(COLOR_TEXT)
      .text(item.value, x, arena.y + labelH + 2, { width: itemWidth - gap });
    const valueH = doc.heightOfString(item.value, { width: itemWidth - gap });
    maxHeight = Math.max(maxHeight, labelH + valueH + 2);
  });

  arena.y += maxHeight + 8;
}

// ---------------------------------------------------------------------------
// Seller / buyer / place-of-supply triad
// ---------------------------------------------------------------------------

function drawPartyTriad(arena: Arena): void {
  const { doc, data } = arena;
  const colGap = 14;
  const colWidth = (CONTENT_WIDTH - 2 * colGap) / 3;
  const blocks: BlockSpec[] = [data.seller, data.buyer, data.pos];

  // Measure the tallest block first so the entire triad breaks to a new page
  // as one unit instead of splitting a block mid-address.
  const blockHeights = blocks.map((block) => {
    const titleH = doc.heightOfString(block.title.toUpperCase(), { width: colWidth });
    const bodyH = block.lines.reduce(
      (acc, line) => acc + textHeight(doc, line, colWidth) + 2,
      0,
    );
    return titleH + 6 + bodyH;
  });

  ensureSpace(arena, Math.max(...blockHeights), false);
  const topY = arena.y;

  blocks.forEach((block: BlockSpec, i: number) => {
    const x = MARGIN_LEFT + i * (colWidth + colGap);
    doc
      .font(FONT_BOLD)
      .fontSize(SIZE_SECTION)
      .fillColor(COLOR_MUTED)
      .text(block.title.toUpperCase(), x, topY, { width: colWidth, characterSpacing: 0.4 });
  });

  arena.y = topY + Math.max(...blocks.map((block) => doc.heightOfString(block.title.toUpperCase(), { width: colWidth }))) + 6;

  blocks.forEach((block: BlockSpec, i: number) => {
    const x = MARGIN_LEFT + i * (colWidth + colGap);
    doc.font(FONT).fontSize(SIZE_BODY).fillColor(COLOR_TEXT);
    for (const line of block.lines) {
      if (!line) continue;
      doc.text(line, x, arena.y, { width: colWidth, lineGap: 0.6 });
      arena.y += textHeight(doc, line, colWidth) + 2;
    }
  });

  arena.y += 8;
  rule(doc, MARGIN_LEFT, arena.y, CONTENT_WIDTH);
  arena.y += 10;
}

// ---------------------------------------------------------------------------
// Line-item table
// ---------------------------------------------------------------------------

function columnX(cols: ColumnSpec[]): number[] {
  const xs: number[] = [];
  let x = MARGIN_LEFT;
  for (const col of cols) {
    xs.push(x);
    x += col.width;
  }
  return xs;
}

function drawCell(doc: PDFKit.PDFDocument, text: string, x: number, y: number, width: number, align: Align, size: number, color: string): void {
  doc
    .font(FONT)
    .fontSize(size)
    .fillColor(color)
    .text(text, x, y, { width, align, lineGap: 0.6, ellipsis: true });
}

function drawTableHeaderBand(arena: Arena): void {
  const { doc, data } = arena;
  const xs = columnX(data.columns);
  const headerHeight = SIZE_TABLE + 9;

  doc
    .rect(MARGIN_LEFT, arena.y, CONTENT_WIDTH, headerHeight)
    .fillColor(COLOR_HEADER_BG)
    .fill();
  data.columns.forEach((col: ColumnSpec, i: number) => {
    drawCell(doc, col.header, xs[i] + 3, arena.y + 4, col.width - 6, col.align ?? "left", SIZE_TABLE, COLOR_TITLE);
  });
  arena.y += headerHeight;
  rule(doc, MARGIN_LEFT, arena.y, CONTENT_WIDTH);
  arena.y += 4;
}

function rowHeight(doc: PDFKit.PDFDocument, row: RowSpec, cols: ColumnSpec[]): number {
  let max = 2;
  row.cells.forEach((cell, i) => {
    if (cell == null) return;
    const col = cols[i];
    if (!col) return;
    max = Math.max(max, textHeight(doc, cell, col.width - 6) + 5);
  });
  if (row.sub) {
    max += SIZE_META + 3;
  }
  return max;
}

function drawTable(arena: Arena): void {
  const { doc, data } = arena;
  const xs = columnX(data.columns);
  const subWidth = (data.columns[0]?.width ?? 0) + (data.columns[1]?.width ?? 0) + (data.columns[2]?.width ?? 0) - 6;

  drawTableHeaderBand(arena);
  arena.inTable = true;

  data.rows.forEach((row: RowSpec, idx: number) => {
    const h = rowHeight(doc, row, data.columns);
    ensureSpace(arena, h, true);

    row.cells.forEach((cell, i) => {
      if (cell == null) return;
      const col = data.columns[i];
      if (!col) return;
      drawCell(doc, cell, xs[i] + 3, arena.y + 3, col.width - 6, col.align ?? "left", SIZE_TABLE, COLOR_TEXT);
    });
    if (row.sub) {
      drawCell(doc, row.sub, xs[0] + 3, arena.y + h - SIZE_META - 1, subWidth, "left", SIZE_META, COLOR_MUTED);
    }
    arena.y += h;
    if (idx < data.rows.length - 1) {
      rule(doc, MARGIN_LEFT, arena.y, CONTENT_WIDTH);
      arena.y += 1;
    }
  });

  arena.inTable = false;
  arena.y += 4;
  ensureSpace(arena, totalsHeight(doc, data), false);
}

// ---------------------------------------------------------------------------
// Totals + grand total
// ---------------------------------------------------------------------------

function totalsHeight(doc: PDFKit.PDFDocument, data: PdfDocumentData): number {
  return data.totals.length * (SIZE_BODY + 4) + 6 + SIZE_BODY + 6;
}

function drawTotalsUnit(arena: Arena): void {
  const { doc, data } = arena;
  const boxWidth = 200;
  const x = PAGE_WIDTH - MARGIN_RIGHT - boxWidth;

  doc.font(FONT).fontSize(SIZE_BODY).fillColor(COLOR_TEXT);
  data.totals.forEach((pair: PairSpec) => {
    doc.text(pair.label, x, arena.y, { width: boxWidth - 90, align: "left" });
    doc.text(pair.value, x + boxWidth - 90, arena.y, { width: 90, align: "right" });
    arena.y += SIZE_BODY + 4;
  });

  rule(doc, x, arena.y, boxWidth);
  arena.y += 6;

  doc
    .font(FONT_BOLD)
    .fontSize(SIZE_BODY)
    .fillColor(COLOR_TITLE)
    .text(data.grandTotalLabel, x, arena.y, { width: boxWidth - 90, align: "left" });
  doc
    .font(FONT_BOLD)
    .fontSize(SIZE_BODY)
    .fillColor(COLOR_ACCENT)
    .text(data.grandTotal, x + boxWidth - 90, arena.y, { width: 90, align: "right" });
  arena.y += SIZE_BODY + 6;
}

// ---------------------------------------------------------------------------
// Footer (drawn per page once the final page count is known)
// ---------------------------------------------------------------------------

function drawFooter(doc: PDFKit.PDFDocument, data: PdfDocumentData, pageIndex: number, totalPages: number): void {
  rule(doc, MARGIN_LEFT, FOOTER_RULE_Y, CONTENT_WIDTH);
  doc
    .font(FONT)
    .fontSize(SIZE_FOOTER)
    .fillColor(COLOR_MUTED)
    .text(safeAscii(data.footerNote), MARGIN_LEFT, FOOTER_RULE_Y + 5, { width: CONTENT_WIDTH - 90 });
  doc
    .font(FONT)
    .fontSize(SIZE_FOOTER)
    .fillColor(COLOR_MUTED)
    .text(`Page ${pageIndex + 1} of ${totalPages}`, PAGE_WIDTH - MARGIN_RIGHT - 70, FOOTER_RULE_Y + 5, {
      width: 70,
      align: "right",
    });
  if (data.footnote) {
    doc
      .font(FONT)
      .fontSize(SIZE_FOOTER)
      .fillColor(COLOR_MUTED)
      .text(safeAscii(data.footnote), MARGIN_LEFT, FOOTER_RULE_Y + 13, { width: CONTENT_WIDTH });
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function renderFinancialPdf(data: PdfDocumentData): Promise<PdfRenderOutput> {
  return new Promise<PdfRenderOutput>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new CreateDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margin: 0,
      bufferPages: true,
      info: {
        Title: docInfoAscii(data.title + " " + data.documentNumber),
        Author: "Medical Agency Platform",
        Subject: docInfoAscii(data.documentNumber),
        Creator: "Medical Agency Platform PDF",
        Producer: "Medical Agency Platform PDF",
        CreationDate: data.documentDate,
        ModDate: data.documentDate,
      },
    });

    const arena: Arena = { doc, data, y: MARGIN_TOP, inTable: false };

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("error", (err: Error) => reject(err));

    drawTitleBlock(arena);
    drawMetaStrip(arena);
    drawPartyTriad(arena);
    drawTable(arena);
    drawTotalsUnit(arena);

    // Stamp the footer on every buffered page BEFORE flushing — pdfkit only
    // reports the page range while pages are still buffered (at the 'end'
    // event the buffer is already drained and count is 0).
    const range = doc.bufferedPageRange();
    const totalPages = range.start + range.count;
    for (let pageIndex = range.start; pageIndex < totalPages; pageIndex += 1) {
      doc.switchToPage(pageIndex);
      drawFooter(doc, data, pageIndex, totalPages);
    }
    doc.flushPages();

    doc.on("end", () => {
      resolve({
        buffer: Buffer.concat(chunks),
        pageCount: totalPages,
        fileFragment: toFileFragment(data.documentNumber),
      });
    });

    doc.end();
  });
}