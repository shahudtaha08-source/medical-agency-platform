import { apiClient } from "./api-client";
import type {
  MedicineTaxClassification,
  UpdateMedicineTaxClassificationInput,
} from "@/types/medicine-tax-classification";

/**
 * Medicine Tax Classification API (Phase 5.4 — HSN/GST foundation).
 *
 * Both endpoints are STAFF/ADMIN-only on the backend: unauthenticated callers
 * get 401, CUSTOMER gets 403. Never used on customer catalog screens.
 *
 * SAFETY MODEL:
 *   - GET returns null until authoritative data is saved; opening a drawer is
 *     read-only and NEVER creates a row.
 *   - PATCH sends ONLY the fields the user changed; null clears a field. The
 *     system never auto-assigns an HSN or picks a GST rate — it only stores
 *     what a staff/admin user enters.
 */

/** GET /api/medicines/:id/tax-classification — null until data is saved. */
export async function fetchMedicineTaxClassification(
  medicineId: number,
): Promise<MedicineTaxClassification | null> {
  const { data } = await apiClient.get<MedicineTaxClassification | null>(
    `/medicines/${medicineId}/tax-classification`,
  );
  return data;
}

/** PATCH /api/medicines/:id/tax-classification — save exactly the supplied fields. */
export async function updateMedicineTaxClassification(
  medicineId: number,
  input: UpdateMedicineTaxClassificationInput,
): Promise<MedicineTaxClassification> {
  const { data } = await apiClient.patch<MedicineTaxClassification>(
    `/medicines/${medicineId}/tax-classification`,
    input,
  );
  return data;
}

/** Human-safe message for a tax-classification API error (never leaks details). */
export function medicineTaxClassificationError(err: unknown): string {
  const status = (err as { response?: { status?: number; data?: { message?: string | string[] } } } | undefined)
    ?.response;
  const code = status?.status;
  if (code === 401) return "Your session has expired. Please sign in again.";
  if (code === 403) return "You do not have permission to manage tax classification.";
  if (code === 404) return "This medicine no longer exists in the catalog.";
  if (code === 400) {
    const message = status?.data?.message;
    if (Array.isArray(message) && message.length > 0) return message[0];
    if (typeof message === "string" && message.length > 0) return message;
    return "Some values are invalid. Check the highlighted fields and try again.";
  }
  return "Could not save tax classification. Please try again.";
}