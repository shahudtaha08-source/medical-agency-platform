/**
 * Business / seller profile (Phase 5.2 — GST & invoice configuration
 * foundation).
 *
 * Mirrors the backend BusinessProfile Prisma model. NULL means UNKNOWN /
 * client data not yet provided. b2bEnabled / eInvoicingEnabled are tri-state:
 * null = undecided (a false would be a real business decision and is never
 * assumed).
 */

export type GSTRegistrationStatus = "PENDING" | "REGISTERED" | "NOT_REGISTERED";
export type PricingTaxMode = "PENDING" | "INCLUSIVE" | "EXCLUSIVE";

/**
 * Preferred invoice print layout (Phase 1.4). Non-null with a server default of
 * A4 — a real stored setting, never an assumption.
 */
export type InvoicePrintFormat = "A4" | "THERMAL_80" | "DOT_MATRIX";

export interface BusinessProfile {
  id: number;
  legalName: string | null;
  tradeName: string | null;
  gstin: string | null;
  pan: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  gstRegistrationStatus: GSTRegistrationStatus;
  pricingTaxMode: PricingTaxMode;
  invoicePrintFormat: InvoicePrintFormat;
  b2bEnabled: boolean | null;
  eInvoicingEnabled: boolean | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateBusinessProfileInput {
  legalName?: string | null;
  tradeName?: string | null;
  gstin?: string | null;
  pan?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  stateCode?: string | null;
  pincode?: string | null;
  phone?: string | null;
  email?: string | null;
  gstRegistrationStatus?: GSTRegistrationStatus;
  pricingTaxMode?: PricingTaxMode;
  invoicePrintFormat?: InvoicePrintFormat;
  b2bEnabled?: boolean | null;
  eInvoicingEnabled?: boolean | null;
}