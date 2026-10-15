import { apiClient } from "./api-client";
import type {
  Invoice,
  InvoiceRegisterQuery,
  InvoiceRegisterResponse,
  UnifiedInvoiceRegisterQuery,
  UnifiedInvoiceRegisterResponse,
} from "@/types/invoice";

/**
 * Order GST Invoice API (Phase 5.7).
 *
 * GET /api/orders/:orderId/invoice — READ-ONLY. CUSTOMER (own order only),
 * STAFF or ADMIN. The invoice is created internally by the backend; there is
 * NO create/update/delete endpoint and nothing here can mutate anything. A
 * null response means the order exists but has no invoice yet — honest state,
 * never fabricated.
 */
export async function fetchOrderInvoice(orderId: number): Promise<Invoice | null> {
  const { data } = await apiClient.get<Invoice | null>(`/orders/${orderId}/invoice`);
  return data;
}

/** Human-safe message for an invoice API error (never leaks details). */
export function orderInvoiceError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "Invoices can only be viewed by the order's customer or staff.";
  if (status === 404) return "That order could not be found or is not yours.";
  return "Could not load the invoice. Please try again.";
}

/**
 * GET /api/invoices — the STAFF/ADMIN invoice register (Phase 5.11).
 * READ-ONLY, server-side paginated with safe filters. CUSTOMER → 403,
 * unauthenticated → 401 (surfaced by the apiClient interceptor).
 */
export async function fetchInvoiceRegister(
  query: InvoiceRegisterQuery,
): Promise<InvoiceRegisterResponse> {
  const { data } = await apiClient.get<InvoiceRegisterResponse>("/invoices", { params: query });
  return data;
}

/** Human-safe message for an invoice-register error (never leaks details). */
export function invoiceRegisterError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "The invoice register is only available to staff or admin accounts.";
  return "Could not load the invoice register. Please try again.";
}

/**
 * GET /api/invoices/unified — the STAFF/ADMIN combined document register
 * (Phase 1.2). READ-ONLY; one date-ordered timeline over online invoices,
 * counter sales and supplier bills. CUSTOMER → 403, unauthenticated → 401.
 */
export async function fetchUnifiedInvoiceRegister(
  query: UnifiedInvoiceRegisterQuery,
): Promise<UnifiedInvoiceRegisterResponse> {
  const { data } = await apiClient.get<UnifiedInvoiceRegisterResponse>("/invoices/unified", {
    params: query,
  });
  return data;
}

/**
 * GET /api/invoices/:id — one frozen invoice (header + line items), by its own
 * id (Phase 1.3). READ-ONLY; STAFF/ADMIN only. Used for the print/reprint view.
 */
export async function fetchInvoiceById(id: number): Promise<Invoice> {
  const { data } = await apiClient.get<Invoice>(`/invoices/${id}`);
  return data;
}

/** Human-safe message for a single-invoice read error (never leaks details). */
export function invoiceByIdError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "This invoice is only available to staff or admin accounts.";
  if (status === 404) return "That invoice could not be found.";
  return "Could not load the invoice. Please try again.";
}

/** Human-safe message for the unified register (same wording as the register). */
export function unifiedRegisterError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "The document register is only available to staff or admin accounts.";
  return "Could not load the document register. Please try again.";
}