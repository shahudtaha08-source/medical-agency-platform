"use client";

import { useEffect, useMemo, useState } from "react";
import { CreditCard, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  useCustomerBillingProfile,
  useUpdateCustomerBillingProfile,
} from "@/hooks/use-customer-billing-profile";
import { customerBillingProfileError } from "@/services/customer-billing-profile.service";
import type {
  CustomerBillingProfile,
  CustomerBillingProfileResponse,
  UpdateCustomerBillingProfileInput,
} from "@/types/customer-billing-profile";

/**
 * Customer Billing Profile (Phase 5.3 — billing foundation).
 *
 * CUSTOMER ONLY — lives at /customer/profile. Owns exactly the caller's own
 * billing data: the Personal fields are prefilled from the real authenticated
 * account (never fabricated), the Billing fields start as empty "Not provided"
 * until the customer saves. Saving sends ONLY the fields the customer changed;
 * GSTIN and business details are optional. No tax/invoice logic here.
 */

const NOT_PROVIDED = "Not provided";

const BILLING_NOTE =
  "GSTIN and business details are optional unless required by the customer's " +
  "billing type. Final GST/invoice rules will be applied after business " +
  "configuration is confirmed.";

/** Effective persisted values: billing row wins, account identity is the fallback. */
function effective(
  profile: CustomerBillingProfile | null,
  account: CustomerBillingProfileResponse["account"],
) {
  return {
    fullName: profile?.fullName ?? account.fullName ?? "",
    phone: profile?.phone ?? account.phone ?? "",
    email: profile?.email ?? account.email ?? "",
    businessName: profile?.businessName ?? "",
    gstin: profile?.gstin ?? "",
    addressLine1: profile?.addressLine1 ?? "",
    addressLine2: profile?.addressLine2 ?? "",
    city: profile?.city ?? "",
    state: profile?.state ?? "",
    stateCode: profile?.stateCode ?? "",
    pincode: profile?.pincode ?? "",
  };
}

type Draft = ReturnType<typeof effective>;

function TextField({
  id,
  label,
  value,
  onChange,
  placeholder = NOT_PROVIDED,
  hint,
  optional,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
  optional?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {label}
        {optional && <span className="text-xs text-muted-foreground"> (optional)</span>}
      </Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={200}
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function CustomerBillingProfileSettings() {
  const { data, isLoading, isError, error } = useCustomerBillingProfile();
  const updateMutation = useUpdateCustomerBillingProfile();

  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    if (data) {
      setDraft(effective(data.profile, data.account));
    }
  }, [data]);

  const baseline = useMemo(
    () => (data ? effective(data.profile, data.account) : null),
    [data],
  );

  const normalizedDraft = useMemo(() => {
    if (!draft) return null;
    const s = (v: string) => (v.trim().length > 0 ? v.trim() : null);
    return {
      fullName: s(draft.fullName),
      phone: s(draft.phone),
      email: s(draft.email),
      businessName: s(draft.businessName),
      gstin: s(draft.gstin),
      addressLine1: s(draft.addressLine1),
      addressLine2: s(draft.addressLine2),
      city: s(draft.city),
      state: s(draft.state),
      stateCode: s(draft.stateCode),
      pincode: s(draft.pincode),
    };
  }, [draft]);

  const changedFields = useMemo(() => {
    if (!baseline || !normalizedDraft) return null;
    const patch: UpdateCustomerBillingProfileInput = {};
    const b = baseline;
    const p = normalizedDraft;
    if (p.fullName !== b.fullName) patch.fullName = p.fullName;
    if (p.phone !== b.phone) patch.phone = p.phone;
    if (p.email !== b.email) patch.email = p.email;
    if (p.businessName !== b.businessName) patch.businessName = p.businessName;
    if (p.gstin !== b.gstin) patch.gstin = p.gstin;
    if (p.addressLine1 !== b.addressLine1) patch.addressLine1 = p.addressLine1;
    if (p.addressLine2 !== b.addressLine2) patch.addressLine2 = p.addressLine2;
    if (p.city !== b.city) patch.city = p.city;
    if (p.state !== b.state) patch.state = p.state;
    if (p.stateCode !== b.stateCode) patch.stateCode = p.stateCode;
    if (p.pincode !== b.pincode) patch.pincode = p.pincode;
    return patch;
  }, [baseline, normalizedDraft]);

  const hasChanges = Boolean(changedFields && Object.keys(changedFields).length > 0);

  function handleSave() {
    if (!changedFields || !hasChanges) return;
    updateMutation.mutate(changedFields);
  }

  const serverError = updateMutation.isError
    ? customerBillingProfileError(updateMutation.error)
    : null;

  if (isLoading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 bg-muted rounded animate-pulse" />
        <div className="space-y-3">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-12 bg-muted rounded animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (isError && !data) {
    return (
      <Card className="border-destructive/30">
        <CardContent className="py-10 flex flex-col items-center gap-3 text-center">
          <CreditCard size={28} className="text-muted-foreground" />
          <p className="text-sm font-medium">Could not load billing details</p>
          <p className="text-xs text-muted-foreground">
            {customerBillingProfileError(error)}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!draft || !baseline || !normalizedDraft) return null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-semibold">Billing Information</h2>
        <p className="text-sm text-muted-foreground mt-1">{BILLING_NOTE}</p>
      </div>

      {updateMutation.isSuccess && (
        <div className="rounded-md bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400 flex items-center justify-between">
          Billing details saved.
          <button
            onClick={() => updateMutation.reset()}
            className="text-xs ml-4 hover:underline"
            aria-label="Dismiss"
          >
            Dismiss
          </button>
        </div>
      )}

      {serverError && (
        <div className="rounded-md bg-destructive/10 border border-destructive/20 px-4 py-2.5 text-xs text-destructive">
          {serverError}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Personal</CardTitle>
          <CardDescription className="text-xs">
            Shown from your account. Saving here stores a billing copy used by
            future invoices.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-2 gap-4">
          <TextField
            id="billing-full-name"
            label="Full Name"
            value={draft.fullName}
            onChange={(v) => setDraft((d) => (d ? { ...d, fullName: v } : d))}
          />
          <TextField
            id="billing-phone"
            label="Phone"
            value={draft.phone}
            onChange={(v) => setDraft((d) => (d ? { ...d, phone: v } : d))}
            hint="10–15 digits, optional leading +."
          />
          <TextField
            id="billing-email"
            label="Email"
            value={draft.email}
            onChange={(v) => setDraft((d) => (d ? { ...d, email: v } : d))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Billing Address</CardTitle>
          <CardDescription className="text-xs">
            Optional — required only if your billing type needs it.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-2 gap-4">
          <TextField
            id="billing-business-name"
            label="Business Name"
            value={draft.businessName}
            onChange={(v) => setDraft((d) => (d ? { ...d, businessName: v } : d))}
            optional
          />
          <TextField
            id="billing-gstin"
            label="GSTIN"
            value={draft.gstin}
            onChange={(v) =>
              setDraft((d) => (d ? { ...d, gstin: v.toUpperCase() } : d))
            }
            hint="15 characters — format validated only."
            optional
          />
          <TextField
            id="billing-address-line-1"
            label="Address Line 1"
            value={draft.addressLine1}
            onChange={(v) => setDraft((d) => (d ? { ...d, addressLine1: v } : d))}
          />
          <TextField
            id="billing-address-line-2"
            label="Address Line 2"
            value={draft.addressLine2}
            onChange={(v) => setDraft((d) => (d ? { ...d, addressLine2: v } : d))}
            optional
          />
          <TextField
            id="billing-city"
            label="City"
            value={draft.city}
            onChange={(v) => setDraft((d) => (d ? { ...d, city: v } : d))}
          />
          <TextField
            id="billing-state"
            label="State"
            value={draft.state}
            onChange={(v) => setDraft((d) => (d ? { ...d, state: v } : d))}
          />
          <TextField
            id="billing-state-code"
            label="State Code"
            value={draft.stateCode}
            onChange={(v) =>
              setDraft((d) => (d ? { ...d, stateCode: v.toUpperCase() } : d))
            }
            hint="2 characters (e.g. 27 or MH)."
          />
          <TextField
            id="billing-pincode"
            label="Pincode"
            value={draft.pincode}
            onChange={(v) =>
              setDraft((d) =>
                d ? { ...d, pincode: v.replace(/\D/g, "").slice(0, 6) } : d,
              )
            }
          />
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          className="gap-1.5"
          onClick={handleSave}
          disabled={!hasChanges || updateMutation.isPending}
        >
          <Save size={14} />
          {updateMutation.isPending ? "Saving…" : "Save changes"}
        </Button>
        {!hasChanges && !updateMutation.isError && (
          <span className="text-xs text-muted-foreground">No changes to save.</span>
        )}
      </div>
    </div>
  );
}