import type { AxiosResponse } from "axios";
import { apiClient } from "./api-client";

/**
 * Binary PDF download (Phase 5.11A). Reuses the SAME axios instance (and its
 * auth + 401 response interceptors) — only this request opts into
 * `responseType: "blob"`. All other API calls keep their default JSON behavior.
 *
 * The server streams `application/pdf` with a Content-Disposition filename;
 * nothing here ever surfaces raw bytes or backend error bodies to the user —
 * errors are mapped to the application's usual safe, web-facing messages.
 */

export interface PdfDownloadRequest {
  /** Absolute path the apiClient instance will prefix (e.g. /orders/7/invoice/pdf). */
  url: string;
  /** Safe fallback filename used when no usable Content-Disposition header exists. */
  fallbackFilename: string;
}

/** Human-safe message for a PDF download failure (never leaks details). */
export function pdfDownloadError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You don't have permission to download this document.";
  if (status === 404) return "That document could not be found.";
  if (status !== undefined && status >= 500) {
    return "The document could not be generated right now. Please try again.";
  }
  return "Could not download the document. Please try again.";
}

/** Safely isolates a sendable filename from a Content-Disposition header. */
function filenameFromContentDisposition(
  header: string | undefined,
  fallback: string,
): string {
  const clean = (raw: string | undefined) => {
    if (!raw) return null;
    // filename="x.pdf" (RFC 5987) or plain filename=x.pdf
    const quoted = /filename="([^"]*)"/i.exec(raw);
    const bare = quoted ? null : /filename=([^;]+)/i.exec(raw);
    const value = (quoted?.[1] ?? bare?.[1] ?? "")
      .trim()
      // Remove invalid file-name characters and any path separators.
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "-")
      .trim();
    if (!value || value.length > 255) return null;
    return value;
  };

  return clean(header) ?? fallback;
}

function sanitizedFallback(name: string): string {
  const base = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-").trim() || "document";
  return base.endsWith(".pdf") ? base : `${base}.pdf`;
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the browser a tick to start the download before freeing the object URL.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Fetches a financial document and triggers a browser download.
 *
 * Throws a sanitized human-safe Error on any failure — raw backend messages
 * and the state of the download are NOT exposed. Automatically revoked object
 * URL; nothing is kept in memory.
 */
export async function downloadPdf(request: PdfDownloadRequest): Promise<void> {
  let response: AxiosResponse<Blob>;

  try {
    response = await apiClient.get<Blob>(request.url, { responseType: "blob" });
  } catch (err) {
    throw new Error(pdfDownloadError(err));
  }

  const data = response.data;
  if (!(data instanceof Blob)) {
    // Defensive: a JSON response (e.g. a serialized Buffer) is never "downloaded".
    throw new Error("The document is not a file right now. Please try again.");
  }
  if (!data.type.includes("pdf")) {
    throw new Error("The document is not a file right now. Please try again.");
  }

  const disposition = response.headers["content-disposition"] as string | undefined;
  const filename = filenameFromContentDisposition(disposition, sanitizedFallback(request.fallbackFilename));
  triggerBrowserDownload(data, filename);
}