/**
 * Deterministic A4 geometry + palette shared by the invoice and credit-note PDF
 * renderers (Phase 5.10). Pure constants so the two documents can never drift.
 */

export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;
export const MARGIN_LEFT = 40;
export const MARGIN_RIGHT = 40;
export const MARGIN_TOP = 44;
export const BODY_BOTTOM = PAGE_HEIGHT - 60; // content must end above footer
export const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_LEFT - MARGIN_RIGHT;
export const FOOTER_RULE_Y = PAGE_HEIGHT - 40;

export const FONT = "Helvetica";
export const FONT_BOLD = "Helvetica-Bold";

export const SIZE_TITLE = 20;
export const SIZE_SECTION = 7;
export const SIZE_BODY = 7;
export const SIZE_META = 6.3;
export const SIZE_TABLE = 6.8;
export const SIZE_FOOTER = 6.5;

export const COLOR_TITLE = "#111827";
export const COLOR_TEXT = "#1f2937";
export const COLOR_MUTED = "#6b7280";
export const COLOR_RULE = "#d1d5db";
export const COLOR_ACCENT = "#b91c1c";
export const COLOR_HEADER_BG = "#f3f4f6";
