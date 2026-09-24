"use client";

import Link from "next/link";
import { AlertTriangle, Building2, CheckCircle2, MapPin } from "lucide-react";
import { useCustomerBillingProfile } from "@/hooks/use-customer-billing-profile";

/**
 * Checkout billing-profile nudge (Phase 5.11) — NON-BLOCKING.
 *
 * Reminds the customer that the order's future invoice will use their saved
 * billing profile (fullName / address / state / optional GSTIN). It NEVER
 * forces a GSTIN, never assumes B2B, never calculates tax, and never blocks
 * order placement — the backend stays the authority and the exact snapshot is
 * frozen at order creation. The "Manage" link goes to /customer/profile where
 * the persisted billing profile is edited.
 */
export function BillingProfileNudge() {
  const { data, isLoading } = useCustomerBillingProfile();

  const profile = data?.profile ?? null;
  const accountName = data?.account.fullName ?? "Your";
  const hasBillingAddress =
    (profile?.addressLine1 && profile?.city && profile?.state) ||
    (profile?.fullName && profile?.gstin);

  return (
    <section
      aria-label="Billing details for this order"
      className="flex items-start gap-3 rounded-xl border bg-card p-4 text-sm"
    >
      <span className="mt-0.5 shrink-0 text-muted-foreground">
        <Building2 size={16} />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex items-center gap-1.5 font-medium">
          Billing details
          {isLoading && <span className="text-xs font-normal text-muted-foreground">(checking…)</span>}
        </p>

        {!isLoading && !hasBillingAddress && (
          <>
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <AlertTriangle size={13} className="shrink-0" />
              No billing details saved yet — {accountName} invoice will carry whatever is on file when the order is
              placed.
            </p>
            <p className="text-xs text-muted-foreground">
              Add a name, address, and state so future invoices are printed correctly. GSTIN is optional.
            </p>
          </>
        )}

        {!isLoading && profile && hasBillingAddress && (
          <>
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <CheckCircle2 size={13} className="shrink-0 text-primary" />
              {profile.fullName ?? data?.account.fullName}
              {profile.gstin ? ` · GSTIN ${profile.gstin}` : " · no GSTIN (not required)"}
            </p>
            {profile.city && profile.state && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <MapPin size={12} className="shrink-0" />
                {[profile.addressLine1, profile.city, profile.state, profile.pincode].filter(Boolean).join(", ")}
              </p>
            )}
          </>
        )}

        {!isLoading && !profile && (
          <p className="text-xs text-muted-foreground">
            Billing details are optional and can be added later.
          </p>
        )}

        <Link
          href="/customer/profile"
          className="inline-block text-xs font-medium text-primary underline-offset-4 hover:underline"
        >
          Manage billing profile →
        </Link>
      </div>
    </section>
  );
}