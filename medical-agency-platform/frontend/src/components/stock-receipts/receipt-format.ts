import type { ReceiptItemMatchStatus, ReceiptStatus } from "@/types/stock-receipt";

/**
 * Display helpers for the stock-receipt workflow.
 *
 * Kept as plain functions rather than components so both the list screen and the
 * review screen can use them, and so a status can never be rendered two
 * different ways in two places.
 */

export function statusLabel(status: ReceiptStatus): string {
  switch (status) {
    case "UPLOADED":
      return "Uploaded";
    case "PROCESSING":
      return "Extracting";
    case "REVIEW_REQUIRED":
      return "Needs review";
    case "PENDING_APPROVAL":
      return "Awaiting owner";
    case "APPROVED":
      return "Approved";
    case "REJECTED":
      return "Rejected";
    case "FAILED":
      return "Extraction failed";
    default:
      return status;
  }
}

/** Badge variant per status, chosen so the owner's queue stands out. */
export function statusVariant(
  status: ReceiptStatus,
): "default" | "secondary" | "outline" | "success" | "warning" | "destructive" {
  switch (status) {
    case "APPROVED":
      return "success";
    case "REVIEW_REQUIRED":
    case "PENDING_APPROVAL":
      return "warning";
    case "REJECTED":
    case "FAILED":
      return "destructive";
    case "PROCESSING":
    case "UPLOADED":
      return "secondary";
    default:
      return "outline";
  }
}

export function matchLabel(status: ReceiptItemMatchStatus): string {
  switch (status) {
    case "MATCHED":
      return "Matched";
    case "NEEDS_REVIEW":
      return "Ambiguous";
    case "UNMATCHED":
      return "Unmatched";
    default:
      return status;
  }
}

export function matchVariant(
  status: ReceiptItemMatchStatus,
): "default" | "secondary" | "outline" | "success" | "warning" | "destructive" {
  switch (status) {
    case "MATCHED":
      return "success";
    case "NEEDS_REVIEW":
      return "warning";
    default:
      return "secondary";
  }
}

/** A draft is editable only while the receipt is under review. */
export function isReviewEditable(status: ReceiptStatus): boolean {
  return (
    status === "UPLOADED" ||
    status === "PROCESSING" ||
    status === "REVIEW_REQUIRED" ||
    status === "FAILED" ||
    status === "REJECTED"
  );
}

/** Human-readable size for a document row. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** `2026-09-01` -> `01 Sep 2026`, without pulling in a date library. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Trim a Decimal string for display without losing its exact value. */
export function formatMoney(value: string | number | null | undefined): string {
  if (value == null || value === "") return "—";
  const n = Number(value);
  return Number.isFinite(n) ? `₹${n.toFixed(2)}` : `₹${String(value)}`;
}
