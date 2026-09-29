import { apiClient } from "./api-client";
import type {
  ApproveStockReceiptResult,
  CreateManualReceiptInput,
  LineMedicineSearch,
  PaginatedStockReceipts,
  ReceiptAuditEntry,
  ReceiptIssue,
  ReceiptValidation,
  StockReceiptDetail,
  StockReceiptQuery,
  UpdateReceiptInput,
} from "@/types/stock-receipt";

/** Mirrors the backend's STOCK_RECEIPT_MAX_BYTES default (15 MB). */
export const STOCK_RECEIPT_MAX_BYTES = 15 * 1024 * 1024;

/** Multipart field carrying the bill (matches the backend controller). */
export const STOCK_RECEIPT_FILE_FIELD = "file";

/**
 * Supplier bill workflow — STAFF for review, ADMIN for the approve/reject
 * decision. Every call here is a read or a review-time edit EXCEPT approve, and
 * approve is the only one that can move live stock. The frontend deliberately
 * exposes no way to set a status, a stock quantity or an inventory batch.
 */

/** GET /api/stock-receipts (STAFF/ADMIN only). */
export async function fetchStockReceipts(
  query: StockReceiptQuery,
): Promise<PaginatedStockReceipts> {
  const { data } = await apiClient.get<PaginatedStockReceipts>("/stock-receipts", {
    params: query,
  });
  return data;
}

/** GET /api/stock-receipts/:id — header, lines, audit trail and live validation. */
export async function fetchStockReceipt(id: number): Promise<StockReceiptDetail> {
  const { data } = await apiClient.get<StockReceiptDetail>(`/stock-receipts/${id}`);
  return data;
}

/** GET /api/stock-receipts/:id/validate — read-only, safe to call on every edit. */
export async function fetchStockReceiptValidation(id: number): Promise<ReceiptValidation> {
  const { data } = await apiClient.get<ReceiptValidation>(`/stock-receipts/${id}/validate`);
  return data;
}

/** GET /api/stock-receipts/:id/audit — the append-only chain of custody. */
export async function fetchStockReceiptAudit(id: number): Promise<ReceiptAuditEntry[]> {
  const { data } = await apiClient.get<ReceiptAuditEntry[]>(`/stock-receipts/${id}/audit`);
  return data;
}

/**
 * POST /api/stock-receipts/upload (STAFF/ADMIN only).
 *
 * Sends the bill as multipart/form-data. The Content-Type override is required:
 * the shared apiClient defaults to `application/json`, which makes axios
 * JSON-stringify the FormData and serialize the File to `{}`. With the override
 * axios forwards the FormData untouched and the browser sets the boundary.
 *
 * The response is always a receipt: an unreadable bill comes back as a FAILED
 * receipt with a reason rather than an error, so the upload is never lost.
 */
export async function uploadStockReceipt(file: File): Promise<StockReceiptDetail> {
  const formData = new FormData();
  formData.append(STOCK_RECEIPT_FILE_FIELD, file);
  const { data } = await apiClient.post<StockReceiptDetail>(
    "/stock-receipts/upload",
    formData,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return data;
}

/** POST /api/stock-receipts/manual — type a bill in with no document at all. */
export async function createManualStockReceipt(
  input: CreateManualReceiptInput,
): Promise<StockReceiptDetail> {
  const { data } = await apiClient.post<StockReceiptDetail>("/stock-receipts/manual", input);
  return data;
}

/** PUT /api/stock-receipts/:id — apply the reviewer's corrections. */
export async function updateStockReceipt(
  id: number,
  input: UpdateReceiptInput,
): Promise<StockReceiptDetail> {
  const { data } = await apiClient.put<StockReceiptDetail>(`/stock-receipts/${id}`, input);
  return data;
}

/** POST /api/stock-receipts/:id/re-extract — retry a FAILED extraction. */
export async function reExtractStockReceipt(id: number): Promise<StockReceiptDetail> {
  await apiClient.post(`/stock-receipts/${id}/re-extract`);
  const { data } = await apiClient.get<StockReceiptDetail>(`/stock-receipts/${id}`);
  return data;
}

/**
 * GET /api/stock-receipts/:id/document — the original bill, as a blob.
 *
 * The document lives on private disk and is only ever reachable through this
 * authenticated route, so the browser must fetch it as a blob (carrying the
 * bearer token) rather than pointing an <a href> at the API: a plain link
 * would not attach the token and would come back as JSON login noise.
 */
export async function downloadStockReceiptDocument(
  id: number,
  originalName: string,
): Promise<void> {
  const { data } = await apiClient.get<Blob>(`/stock-receipts/${id}/document`, {
    responseType: "blob",
  });
  const url = URL.createObjectURL(data);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = originalName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** GET /api/stock-receipts/lines/:itemId/medicines — shortlist + search for one line. */
export async function fetchLineMedicines(
  itemId: number,
  q: string,
): Promise<LineMedicineSearch> {
  const { data } = await apiClient.get<LineMedicineSearch>(
    `/stock-receipts/lines/${itemId}/medicines`,
    { params: { q } },
  );
  return data;
}

/** PUT /api/stock-receipts/lines/:itemId/medicine — the reviewer confirms a match. */
export async function confirmLineMedicine(
  itemId: number,
  medicineId: number,
): Promise<StockReceiptDetail> {
  const { data } = await apiClient.put<StockReceiptDetail>(
    `/stock-receipts/lines/${itemId}/medicine`,
    { medicineId },
  );
  return data;
}

/** POST /api/stock-receipts/:id/submit — hand the reviewed receipt to the owner. */
export async function submitStockReceipt(id: number): Promise<StockReceiptDetail> {
  const { data } = await apiClient.post<StockReceiptDetail>(`/stock-receipts/${id}/submit`);
  return data;
}

/** POST /api/stock-receipts/:id/approve — ADMIN ONLY; posts the stock. */
export async function approveStockReceipt(
  id: number,
  reason?: string,
): Promise<ApproveStockReceiptResult> {
  const { data } = await apiClient.post<ApproveStockReceiptResult>(
    `/stock-receipts/${id}/approve`,
    { reason },
  );
  return data;
}

/** POST /api/stock-receipts/:id/reject — ADMIN ONLY; never touches stock. */
export async function rejectStockReceipt(id: number, reason: string): Promise<StockReceiptDetail> {
  const { data } = await apiClient.post<StockReceiptDetail>(`/stock-receipts/${id}/reject`, {
    reason,
  });
  return data;
}

// ---------------------------------------------------------------------------
// Error mappers
//
// The submit/approve endpoints answer 400 with a full issue list, so those
// mappers surface the server's own wording rather than a generic failure. A
// reviewer must be told exactly what is still wrong.
// ---------------------------------------------------------------------------

/** Pull the `validation.issues` array out of a 400/409 body, if present. */
function issuesFrom(error: unknown): ReceiptIssue[] {
  const validation = (error as {
    response?: { data?: { validation?: { issues?: ReceiptIssue[] } } };
  })?.response?.data?.validation;
  return Array.isArray(validation?.issues) ? validation.issues : [];
}

/** Pull the backend's message out of an axios error body. */
function messageFrom(error: unknown): string | null {
  const message = (error as {
    response?: { data?: { message?: string | string[] } };
  })?.response?.data?.message;
  if (Array.isArray(message) && message.length > 0) return message.join("; ");
  if (typeof message === "string" && message.length > 0) return message;
  return null;
}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | undefined)?.response?.status;
}

export function stockReceiptUploadError(error: unknown): string {
  const status = statusOf(error);
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission to upload supplier bills.";
  if (status === 413) return "That bill is too large. The maximum size is 15 MB.";
  if (status === 400) {
    return messageFrom(error) ?? "The bill could not be read. Try a different file or enter it by hand.";
  }
  return "The bill could not be uploaded. Please try again.";
}

export function stockReceiptListError(error: unknown): string {
  const status = statusOf(error);
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "Supplier bills are not available to your account.";
  return "Could not load supplier bills. Please try again.";
}

/**
 * For a blocked submit/approve. Prefers the server's issue list, because the
 * whole point of the endpoint refusing is to enumerate what is still missing.
 */
export function stockReceiptDecisionError(error: unknown): string {
  const status = statusOf(error);
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "Only the owner (admin) can approve or reject a bill.";
  if (status === 409) {
    return messageFrom(error) ?? "This bill has already been decided. No stock was posted.";
  }
  const issues = issuesFrom(error);
  if (issues.length > 0) {
    const blocking = issues.filter((i) => i.severity === "ERROR");
    const shown = (blocking.length > 0 ? blocking : issues).slice(0, 4);
    const summary = shown
      .map((i) => (i.lineNumber == null ? i.message : `Line ${i.lineNumber}: ${i.message}`))
      .join(" ");
    const extra = (blocking.length > 0 ? blocking : issues).length - shown.length;
    return extra > 0 ? `${summary} (+${extra} more)` : summary;
  }
  return messageFrom(error) ?? "This bill is not ready. Nothing was posted.";
}

export function stockReceiptUpdateError(error: unknown): string {
  const status = statusOf(error);
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission to edit supplier bills.";
  if (status === 409) {
    return messageFrom(error) ?? "This bill is locked and can no longer be edited.";
  }
  if (status === 400) return messageFrom(error) ?? "Those corrections could not be saved.";
  return "The corrections could not be saved. Please try again.";
}
