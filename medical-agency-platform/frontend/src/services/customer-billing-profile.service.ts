import { apiClient } from "./api-client";
import type {
  CustomerBillingProfile,
  CustomerBillingProfileResponse,
  UpdateCustomerBillingProfileInput,
} from "@/types/customer-billing-profile";

/**
 * Customer Billing Profile API (Phase 5.3 — billing foundation).
 *
 * Both endpoints are CUSTOMER-only on the backend: unauthenticated callers get
 * 401, STAFF/ADMIN get 403, and the caller can only ever reach their OWN row —
 * the server derives userId from the JWT, so this client has no userId to send.
 * Only the fields present in an update are written; null clears a field.
 */

/** GET /api/customer/billing-profile — the caller's own billing data. */
export async function fetchCustomerBillingProfile(): Promise<CustomerBillingProfileResponse> {
  const { data } = await apiClient.get<CustomerBillingProfileResponse>(
    "/customer/billing-profile",
  );
  return data;
}

/** PATCH /api/customer/billing-profile — update the caller's own billing data. */
export async function updateCustomerBillingProfile(
  input: UpdateCustomerBillingProfileInput,
): Promise<CustomerBillingProfile> {
  const { data } = await apiClient.patch<CustomerBillingProfile>(
    "/customer/billing-profile",
    input,
  );
  return data;
}

/** Human-safe message for a billing-profile API error (never leaks details). */
export function customerBillingProfileError(err: unknown): string {
  const status = (err as { response?: { status?: number; data?: { message?: string | string[] } } } | undefined)
    ?.response;
  const code = status?.status;
  if (code === 401) return "Your session has expired. Please sign in again.";
  if (code === 403) return "You do not have permission to view billing details.";
  if (code === 400) {
    const message = status?.data?.message;
    if (Array.isArray(message) && message.length > 0) return message[0];
    if (typeof message === "string" && message.length > 0) return message;
    return "Some values are invalid. Check the highlighted fields and try again.";
  }
  return "Could not load billing details. Please try again.";
}