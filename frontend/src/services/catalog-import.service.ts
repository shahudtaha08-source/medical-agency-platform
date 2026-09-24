import { apiClient } from "./api-client";
import type {
  CatalogImportConfirmRequest,
  CatalogImportConfirmResult,
  CatalogImportConfirmRow,
  CatalogImportPreview,
} from "@/types/catalog-import";

/**
 * Mirrors the backend catalog-import upload limit (10 MB). The server remains
 * the final authority — this constant only lets the UI avoid obviously futile
 * network requests and show a friendly client-side warning for oversized files.
 */
export const CATALOG_IMPORT_MAX_BYTES = 10 * 1024 * 1024;

/** Multipart field carrying the CSV (matches the backend controller). */
export const CATALOG_IMPORT_FILE_FIELD = "file";

/**
 * POST /api/catalog-import/preview (STAFF/ADMIN only).
 *
 * Sends the CSV as multipart/form-data. The boundary is derived by the
 * browser/axios, so we never set Content-Type manually. The CSV file is the
 * only business input — no Medicine IDs, ShopMedicine IDs, inventory IDs,
 * pricing overrides or status changes are ever sent. The server performs only
 * read-only parsing + master matching and writes nothing.
 */
export async function previewCatalogImport(file: File): Promise<CatalogImportPreview> {
  const formData = new FormData();
  formData.append(CATALOG_IMPORT_FILE_FIELD, file);
  const { data } = await apiClient.post<CatalogImportPreview>(
    "/catalog-import/preview",
    formData,
    {
      // The apiClient sets a default `Content-Type: application/json`, which
      // makes axios JSON-stringify FormData (serializing the File to `{}`).
      // Override it so axios forwards the FormData untouched and the
      // browser sets `multipart/form-data` with the correct boundary.
      headers: { "Content-Type": "multipart/form-data" },
    },
  );
  return data;
}

/**
 * Map backend errors to safe, user-facing messages. Never exposes stack
 * traces, Prisma errors, SQL, or internal server details.
 */
export function catalogImportPreviewError(error: unknown): string {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;

  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission to preview catalog imports.";
  if (status === 413) return "File is too large. Maximum size is 10 MB.";

  if (status === 400) {
    const msg = (error as {
      response?: { data?: { message?: string | string[] } };
    })?.response?.data?.message;
    if (Array.isArray(msg) && msg.length > 0) return msg.join("; ");
    if (typeof msg === "string" && msg.length > 0) return msg;
    return "The file could not be previewed. Check the CSV and try again.";
  }

  return "Unable to generate catalog preview. Please try again.";
}

/**
 * POST /api/catalog-import/confirm (STAFF/ADMIN only).
 *
 * Sends ONLY the confirm DTO: the reviewed rows with `{ sourceRowNumber,
 * medicineId, sellingPrice, discountPercent?, isActive? }`. No raw CSV, no
 * Master Medicine objects, no client-only metadata — and no client-computed
 * final price (the backend response is authoritative). The backend commits
 * the batch atomically, create-only.
 */
export async function confirmCatalogImport(
  rows: CatalogImportConfirmRow[],
): Promise<CatalogImportConfirmResult> {
  const body: CatalogImportConfirmRequest = { rows };
  const { data } = await apiClient.post<CatalogImportConfirmResult>(
    "/catalog-import/confirm",
    body,
  );
  return data;
}

/** Pull the safe backend `message` out of an ApiError shape (string | string[]). */
function backendMessage(error: unknown): string | null {
  const msg = (error as { response?: { data?: { message?: unknown } } } | undefined)?.response
    ?.data?.message;
  if (typeof msg === "string" && msg.length > 0) return msg;
  if (Array.isArray(msg) && msg.length > 0) return msg.join("; ");
  return null;
}

/**
 * Map confirm errors to safe, user-facing messages. 409 conflicts show the
 * server message and never imply a successful import — the review state stays
 * intact so the user can fix the conflict and retry.
 */
export function catalogImportConfirmError(error: unknown): string {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  const message = backendMessage(error);

  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission to confirm catalog imports.";
  if (status === 404)
    return (
      message ??
      "One or more selected Master Medicines no longer exist. Re-select them and try again."
    );
  if (status === 409)
    return (
      message ??
      "Nothing was imported — one or more of these medicines are already in the Shop Catalog. " +
        "Review the rows and try again."
    );
  if (status === 400)
    return (
      message ??
      "The confirmed rows are invalid. Check the review and correct the rows before retrying."
    );

  return "The import could not be confirmed. Please try again.";
}