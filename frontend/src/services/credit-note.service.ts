import { apiClient } from "./api-client";
import type { CreditNote, CreditNoteRegisterQuery, CreditNoteRegisterResponse } from "@/types/credit-note";

/**
 * Order GST Credit Note API (Phase 5.9 + Phase 5.11A frontend delivery).
 *
 * GET /api/orders/:orderId/credit-note — READ-ONLY. CUSTOMER (own order only),
 * STAFF or ADMIN. A null response means the order has no credit note yet; a
 * foreign/nonexistent order yields the same 404 for customers (no existence
 * leak). Nothing here can create, edit or delete a credit note.
 */
export async function fetchOrderCreditNote(orderId: number): Promise<CreditNote | null> {
  const { data } = await apiClient.get<CreditNote | null>(`/orders/${orderId}/credit-note`);
  return data;
}

/** Human-safe message for the credit-note read (never leaks details). */
export function creditNoteError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "Credit notes can only be viewed by the order's customer or staff.";
  if (status === 404) return "That order could not be found or is not yours.";
  return "Could not load the credit note. Please try again.";
}

/**
 * GET /api/credit-notes — the STAFF/ADMIN credit-note register (Phase 5.11).
 * READ-ONLY, server-side paginated with safe filters. CUSTOMER → 403,
 * unauthenticated → 401 (surfaced by the apiClient interceptor).
 */
export async function fetchCreditNoteRegister(
  query: CreditNoteRegisterQuery,
): Promise<CreditNoteRegisterResponse> {
  const { data } = await apiClient.get<CreditNoteRegisterResponse>("/credit-notes", { params: query });
  return data;
}

/** Human-safe message for a credit-note-register error (never leaks details). */
export function creditNoteRegisterError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "The credit-note register is only available to staff or admin accounts.";
  return "Could not load the credit-note register. Please try again.";
}