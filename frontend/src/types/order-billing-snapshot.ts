/**
 * Order Billing Snapshot (Phase 5.5 — Immutable Seller/Buyer + Place of Supply).
 *
 * A frozen copy of the seller, buyer, and resolved place of supply captured
 * the first time the snapshot is created for an order. Later changes to
 * BusinessProfile or CustomerBillingProfile never alter it. Every field is
 * nullable — client data is still pending, so NULL is the honest state and no
 * fake value is ever shown. Not associated with any tax/invoice logic yet.
 */

export interface OrderBillingSnapshot {
  id: number;
  orderId: number;

  sellerLegalName: string | null;
  sellerTradeName: string | null;
  sellerGstin: string | null;
  sellerPan: string | null;
  sellerAddressLine1: string | null;
  sellerAddressLine2: string | null;
  sellerCity: string | null;
  sellerState: string | null;
  sellerStateCode: string | null;
  sellerPincode: string | null;

  buyerFullName: string | null;
  buyerBusinessName: string | null;
  buyerGstin: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  buyerAddressLine1: string | null;
  buyerAddressLine2: string | null;
  buyerCity: string | null;
  buyerState: string | null;
  buyerStateCode: string | null;
  buyerPincode: string | null;

  placeOfSupplyState: string | null;
  placeOfSupplyStateCode: string | null;

  createdAt: string;
}