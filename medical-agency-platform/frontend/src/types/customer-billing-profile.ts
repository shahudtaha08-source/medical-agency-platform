/**
 * Customer Billing Profile (Phase 5.3 — customer billing foundation).
 *
 * Customer-entered billing information, captured once per customer and
 * reusable by future GST/POS/invoice processing. Mirrors the backend
 * CustomerBillingProfile Prisma model.
 *
 * NULL means "not provided" — GSTIN and business details are OPTIONAL (a B2C
 * customer may never supply them). Nothing is invented or seeded; the billing
 * table stays empty until the customer actually saves.
 */

export interface CustomerBillingProfile {
  id: number;
  userId: number;
  fullName: string | null;
  businessName: string | null;
  gstin: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * GET /api/customer/billing-profile response.
 *
 * `profile` is the persisted billing row (null until the customer saves).
 * `account` is the read-only authenticated user identity (real values from the
 * User row — never fabricated) used to prefill the Personal section without
 * persisting anything.
 */
export interface CustomerBillingProfileResponse {
  account: {
    fullName: string;
    email: string;
    phone: string | null;
  };
  profile: CustomerBillingProfile | null;
}

/** PATCH input — only fields present are written; null clears a field.
 *  There is deliberately NO userId field: ownership is derived server-side
 *  from the JWT. */
export interface UpdateCustomerBillingProfileInput {
  fullName?: string | null;
  businessName?: string | null;
  gstin?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  stateCode?: string | null;
  pincode?: string | null;
  phone?: string | null;
  email?: string | null;
}