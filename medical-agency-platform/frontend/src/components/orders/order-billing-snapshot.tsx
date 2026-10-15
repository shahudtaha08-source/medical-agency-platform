"use client";

import { FileText } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useOrderBillingSnapshot } from "@/hooks/use-order-billing-snapshot";
import { orderBillingSnapshotError } from "@/services/order-billing-snapshot.service";

/**
 * Billing Snapshot section (Phase 5.5) — READ-ONLY verification block for the
 * Staff/Admin order detail page only.
 *
 * Shows the frozen seller/buyer/place-of-supply values captured when the
 * snapshot was created, or a "not created yet" state. It is purely a viewer —
 * no create, edit, or delete affordance exists, and this component is never
 * mounted on customer screens.
 */

const DASH = "—";

function Row({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium break-words text-right">{value && value.trim() ? value : DASH}</span>
    </div>
  );
}

export function OrderBillingSnapshotSection({ orderId }: { orderId: string }) {
  const { data: snapshot, isLoading, isError, error } = useOrderBillingSnapshot(orderId);

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Billing Snapshot</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <div className="h-4 bg-muted rounded animate-pulse" />
            <div className="h-4 bg-muted rounded animate-pulse" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (isError) {
    return (
      <Card className="border-destructive/30">
        <CardContent className="py-4 text-xs text-destructive">
          {orderBillingSnapshotError(error)}
        </CardContent>
      </Card>
    );
  }

  if (!snapshot) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Billing Snapshot</CardTitle>
          <CardDescription className="text-xs">
            Immutable seller / buyer / place-of-supply record for future invoicing.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3 text-sm text-muted-foreground">
          <FileText size={18} />
          <span>
            No billing snapshot for this order yet. Snapshots are created by a
            later invoice phase; nothing here is invented.
          </span>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Billing Snapshot</CardTitle>
        <CardDescription className="text-xs">
          Frozen at capture time — later profile changes never alter it. Client
          values are still pending, shown as —.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Seller</p>
          <div className="space-y-1">
            <Row label="Legal name" value={snapshot.sellerLegalName} />
            <Row label="Trade name" value={snapshot.sellerTradeName} />
            <Row label="GSTIN" value={snapshot.sellerGstin} />
            <Row label="PAN" value={snapshot.sellerPan} />
            <Row label="Address" value={[
              snapshot.sellerAddressLine1,
              snapshot.sellerAddressLine2,
              [snapshot.sellerCity, snapshot.sellerState, snapshot.sellerPincode].filter(Boolean).join(", "),
            ].filter(Boolean).join(", ")} />
            <Row label="State code" value={snapshot.sellerStateCode} />
          </div>
        </div>

        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Buyer</p>
          <div className="space-y-1">
            <Row label="Full name" value={snapshot.buyerFullName} />
            <Row label="Business name" value={snapshot.buyerBusinessName} />
            <Row label="GSTIN" value={snapshot.buyerGstin} />
            <Row label="Email" value={snapshot.buyerEmail} />
            <Row label="Phone" value={snapshot.buyerPhone} />
            <Row label="Address" value={[
              snapshot.buyerAddressLine1,
              snapshot.buyerAddressLine2,
              [snapshot.buyerCity, snapshot.buyerState, snapshot.buyerPincode].filter(Boolean).join(", "),
            ].filter(Boolean).join(", ")} />
            <Row label="State code" value={snapshot.buyerStateCode} />
          </div>
        </div>

        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Place of supply</p>
          <div className="space-y-1">
            <Row label="State" value={snapshot.placeOfSupplyState} />
            <Row label="State code" value={snapshot.placeOfSupplyStateCode} />
          </div>
        </div>

        <p className="pt-1 text-[11px] text-muted-foreground">
          Captured {new Date(snapshot.createdAt).toLocaleString("en-IN")} — read-only, snapshot #{snapshot.id}
        </p>
      </CardContent>
    </Card>
  );
}