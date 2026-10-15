import { apiClient } from "./api-client";
import type { BusinessProfile, UpdateBusinessProfileInput } from "@/types/business-profile";

/**
 * Business / seller profile API (Phase 5.2 — GST & invoice foundation).
 *
 * Both endpoints are STAFF/ADMIN-only on the backend; customers get 403 and
 * unauthenticated callers get 401 (JwtAuthGuard). Only the fields present in
 * an update are written, and null clears a field — this client never invents
 * a value the staff/admin did not enter.
 */

/** GET /api/business-profile — returns the real profile; unset fields are null. */
export async function fetchBusinessProfile(): Promise<BusinessProfile> {
  const { data } = await apiClient.get<BusinessProfile>("/business-profile");
  return data;
}

/** PATCH /api/business-profile — update only the supplied fields. */
export async function updateBusinessProfile(
  input: UpdateBusinessProfileInput,
): Promise<BusinessProfile> {
  const { data } = await apiClient.patch<BusinessProfile>("/business-profile", input);
  return data;
}

/** Human-safe message for a business-profile API error (never leaks details). */
export function businessProfileError(err: unknown): string {
  const status = (err as { response?: { status?: number; data?: { message?: string | string[] } } } | undefined)
    ?.response;
  const code = status?.status;
  if (code === 401) return "Your session has expired. Please sign in again.";
  if (code === 403) return "You do not have permission to view seller settings.";
  if (code === 400) {
    const message = status?.data?.message;
    if (Array.isArray(message) && message.length > 0) return message[0];
    if (typeof message === "string" && message.length > 0) return message;
    return "Some values are invalid. Check the highlighted fields and try again.";
  }
  return "Could not load seller settings. Please try again.";
}