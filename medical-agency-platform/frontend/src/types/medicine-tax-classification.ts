/**
 * Medicine Tax Classification (Phase 5.4 — HSN/GST foundation).
 *
 * A medicine has AT MOST ONE classification row, keyed on the MASTER medicine
 * (never ShopMedicine). Until STAFF/ADMIN saves authoritative data the API
 * returns null — this system never invents an HSN or GST rate for the
 * ~254k medicines in the catalog. gstRate/cessRate are Prisma Decimal and
 * serialize as strings over JSON.
 */

export type MedicineTaxability =
  | "PENDING"
  | "TAXABLE"
  | "EXEMPT"
  | "NIL_RATED"
  | "NON_TAXABLE";

export interface MedicineTaxClassification {
  id: number;
  medicineId: number;
  hsnCode: string | null;
  gstRate: string | null;
  taxability: MedicineTaxability;
  cessRate: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * PATCH payload. Ownership comes from the route :id alone — this type has no
 * medicineId, sellingPrice, inventory, payment, or order fields (the backend
 * rejects them with 400). Absent key = leave unchanged; null = clear.
 */
export interface UpdateMedicineTaxClassificationInput {
  hsnCode?: string | null;
  gstRate?: number | null;
  taxability?: MedicineTaxability;
  cessRate?: number | null;
}