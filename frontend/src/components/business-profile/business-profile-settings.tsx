"use client";

import { useEffect, useMemo, useState } from "react";
import { Building2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useBusinessProfile, useUpdateBusinessProfile } from "@/hooks/use-business-profile";
import { businessProfileError } from "@/services/business-profile.service";
import type {
  GSTRegistrationStatus,
  InvoicePrintFormat,
  PricingTaxMode,
  UpdateBusinessProfileInput,
} from "@/types/business-profile";

/**
 * Business / seller profile settings (Phase 5.2 — GST & invoice foundation).
 *
 * STAFF/ADMIN ONLY — the page lives under /staff and /admin (guarded by
 * middleware for navigation) and the backend rejects customers (403) and
 * unauthenticated callers (401) regardless. NULL fields render as
 * "Client information pending" — no fake placeholder values are ever shown,
 * and the save button sends ONLY the fields the user changed.
 */

const PENDING_PLACEHOLDER = "Client information pending";

type TriState = "undecided" | "yes" | "no";

const triStateToBoolean = (v: TriState): boolean | null =>
  v === "undecided" ? null : v === "yes";

const booleanToTriState = (v: boolean | null): TriState =>
  v === null ? "undecided" : v ? "yes" : "no";

const GstRegistrationOptions: { value: GSTRegistrationStatus; label: string }[] = [
  { value: "PENDING", label: "Not confirmed yet (PENDING)" },
  { value: "REGISTERED", label: "Registered" },
  { value: "NOT_REGISTERED", label: "Not registered" },
];

const PricingTaxOptions: { value: PricingTaxMode; label: string }[] = [
  { value: "PENDING", label: "Not decided yet (PENDING)" },
  { value: "INCLUSIVE", label: "Prices include GST" },
  { value: "EXCLUSIVE", label: "Prices exclude GST" },
];

const TriStateOptions: { value: TriState; label: string }[] = [
  { value: "undecided", label: "Not decided yet" },
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

const InvoicePrintFormatOptions: { value: InvoicePrintFormat; label: string }[] = [
  { value: "A4", label: "A4 sheet" },
  { value: "THERMAL_80", label: "80mm thermal roll" },
  { value: "DOT_MATRIX", label: "Dot matrix (continuous)" },
];

function TextField({
  id,
  label,
  value,
  onChange,
  placeholder = PENDING_PLACEHOLDER,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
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

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function BusinessProfileSettings() {
  const { data: profile, isLoading, isError, error } = useBusinessProfile();
  const updateMutation = useUpdateBusinessProfile();

  // Local draft, re-synced whenever the server profile changes.
  const [draft, setDraft] = useState<{
    legalName: string;
    tradeName: string;
    gstin: string;
    pan: string;
    addressLine1: string;
    addressLine2: string;
    city: string;
    state: string;
    stateCode: string;
    pincode: string;
    phone: string;
    email: string;
    gstRegistrationStatus: GSTRegistrationStatus;
    pricingTaxMode: PricingTaxMode;
    invoicePrintFormat: InvoicePrintFormat;
    b2bEnabled: TriState;
    eInvoicingEnabled: TriState;
  } | null>(null);

  useEffect(() => {
    if (profile) {
      setDraft({
        legalName: profile.legalName ?? "",
        tradeName: profile.tradeName ?? "",
        gstin: profile.gstin ?? "",
        pan: profile.pan ?? "",
        addressLine1: profile.addressLine1 ?? "",
        addressLine2: profile.addressLine2 ?? "",
        city: profile.city ?? "",
        state: profile.state ?? "",
        stateCode: profile.stateCode ?? "",
        pincode: profile.pincode ?? "",
        phone: profile.phone ?? "",
        email: profile.email ?? "",
        gstRegistrationStatus: profile.gstRegistrationStatus,
        pricingTaxMode: profile.pricingTaxMode,
        invoicePrintFormat: profile.invoicePrintFormat,
        b2bEnabled: booleanToTriState(profile.b2bEnabled),
        eInvoicingEnabled: booleanToTriState(profile.eInvoicingEnabled),
      });
    }
  }, [profile]);

  const setField = <K extends keyof NonNullable<typeof draft>>(key: K, value: NonNullable<typeof draft>[K]) => {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
  };

  const normalizedDraft = useMemo(() => {
    if (!draft) return null;
    const s = (v: string) => (v.trim().length > 0 ? v.trim() : null);
    return {
      legalName: s(draft.legalName),
      tradeName: s(draft.tradeName),
      gstin: s(draft.gstin),
      pan: s(draft.pan),
      addressLine1: s(draft.addressLine1),
      addressLine2: s(draft.addressLine2),
      city: s(draft.city),
      state: s(draft.state),
      stateCode: s(draft.stateCode),
      pincode: s(draft.pincode),
      phone: s(draft.phone),
      email: s(draft.email),
      gstRegistrationStatus: draft.gstRegistrationStatus,
      pricingTaxMode: draft.pricingTaxMode,
      invoicePrintFormat: draft.invoicePrintFormat,
      b2bEnabled: triStateToBoolean(draft.b2bEnabled),
      eInvoicingEnabled: triStateToBoolean(draft.eInvoicingEnabled),
    };
  }, [draft]);

  const changedFields = useMemo(() => {
    if (!profile || !normalizedDraft) return null;
    const patch: UpdateBusinessProfileInput = {};
    const p = normalizedDraft;
    if (p.legalName !== profile.legalName) patch.legalName = p.legalName;
    if (p.tradeName !== profile.tradeName) patch.tradeName = p.tradeName;
    if (p.gstin !== profile.gstin) patch.gstin = p.gstin;
    if (p.pan !== profile.pan) patch.pan = p.pan;
    if (p.addressLine1 !== profile.addressLine1) patch.addressLine1 = p.addressLine1;
    if (p.addressLine2 !== profile.addressLine2) patch.addressLine2 = p.addressLine2;
    if (p.city !== profile.city) patch.city = p.city;
    if (p.state !== profile.state) patch.state = p.state;
    if (p.stateCode !== profile.stateCode) patch.stateCode = p.stateCode;
    if (p.pincode !== profile.pincode) patch.pincode = p.pincode;
    if (p.phone !== profile.phone) patch.phone = p.phone;
    if (p.email !== profile.email) patch.email = p.email;
    if (p.gstRegistrationStatus !== profile.gstRegistrationStatus) {
      patch.gstRegistrationStatus = p.gstRegistrationStatus;
    }
    if (p.pricingTaxMode !== profile.pricingTaxMode) patch.pricingTaxMode = p.pricingTaxMode;
    if (p.invoicePrintFormat !== profile.invoicePrintFormat) {
      patch.invoicePrintFormat = p.invoicePrintFormat;
    }
    if (p.b2bEnabled !== profile.b2bEnabled) patch.b2bEnabled = p.b2bEnabled;
    if (p.eInvoicingEnabled !== profile.eInvoicingEnabled) {
      patch.eInvoicingEnabled = p.eInvoicingEnabled;
    }
    return patch;
  }, [profile, normalizedDraft]);

  const hasChanges = Boolean(changedFields && Object.keys(changedFields).length > 0);

  function handleSave() {
    if (!changedFields || !hasChanges) return;
    updateMutation.mutate(changedFields);
  }

  const serverError =
    updateMutation.isError ? businessProfileError(updateMutation.error) : null;

  if (isLoading && !profile) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 bg-muted rounded animate-pulse" />
        <div className="space-y-3">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-12 bg-muted rounded animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (isError && !profile) {
    return (
      <Card className="border-destructive/30 max-w-2xl">
        <CardContent className="py-10 flex flex-col items-center gap-3 text-center">
          <Building2 size={28} className="text-muted-foreground" />
          <p className="text-sm font-medium">Could not load seller settings</p>
          <p className="text-xs text-muted-foreground">
            {businessProfileError(error)}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!draft) return null;

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold">Business Profile</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Seller identity &amp; GST configuration used by future invoicing. This phase only
            stores configuration — no tax is calculated or invoiced yet.
          </p>
        </div>
        <Badge
          variant={profile?.gstRegistrationStatus === "REGISTERED" ? "default" : "outline"}
        >
          GST: {profile?.gstRegistrationStatus ?? "PENDING"}
        </Badge>
      </div>

      {updateMutation.isSuccess && (
        <div className="rounded-md bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400 flex items-center justify-between">
          Seller settings saved.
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
          <CardTitle className="text-base">Identity</CardTitle>
          <CardDescription className="text-xs">
            Legal name, trade name and government identifiers. Left blank until the client
            provides confirmed documents.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-2 gap-4">
          <TextField
            id="legal-name"
            label="Legal Name"
            value={draft.legalName}
            onChange={(v) => setField("legalName", v)}
          />
          <TextField
            id="trade-name"
            label="Trade Name"
            value={draft.tradeName}
            onChange={(v) => setField("tradeName", v)}
          />
          <TextField
            id="gstin"
            label="GSTIN"
            value={draft.gstin}
            onChange={(v) => setField("gstin", v.toUpperCase())}
            hint="15 characters — format validated only."
          />
          <TextField
            id="pan"
            label="PAN"
            value={draft.pan}
            onChange={(v) => setField("pan", v.toUpperCase())}
            hint="10 characters — format validated only."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Registered Address</CardTitle>
          <CardDescription className="text-xs">
            Legal/business address pending confirmation from the client.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-2 gap-4">
          <TextField
            id="address-line-1"
            label="Address Line 1"
            value={draft.addressLine1}
            onChange={(v) => setField("addressLine1", v)}
          />
          <TextField
            id="address-line-2"
            label="Address Line 2"
            value={draft.addressLine2}
            onChange={(v) => setField("addressLine2", v)}
          />
          <TextField
            id="city"
            label="City"
            value={draft.city}
            onChange={(v) => setField("city", v)}
          />
          <TextField
            id="state"
            label="State"
            value={draft.state}
            onChange={(v) => setField("state", v)}
          />
          <TextField
            id="state-code"
            label="State Code"
            value={draft.stateCode}
            onChange={(v) => setField("stateCode", v.toUpperCase())}
            hint="2 characters (e.g. 27 or MH)."
          />
          <TextField
            id="pincode"
            label="Pincode"
            value={draft.pincode}
            onChange={(v) => setField("pincode", v.replace(/\D/g, "").slice(0, 6))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Contact</CardTitle>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-2 gap-4">
          <TextField
            id="phone"
            label="Phone"
            value={draft.phone}
            onChange={(v) => setField("phone", v)}
            hint="10–15 digits, optional leading +."
          />
          <TextField
            id="email"
            label="Email"
            value={draft.email}
            onChange={(v) => setField("email", v)}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">GST &amp; Pricing Decisions</CardTitle>
          <CardDescription className="text-xs">
            All start as PENDING / not-decided. Nothing is assumed until confirmed.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-2 gap-4">
          <SelectField
            id="gst-registration-status"
            label="GST Registration Status"
            value={draft.gstRegistrationStatus}
            onChange={(v) => setField("gstRegistrationStatus", v as GSTRegistrationStatus)}
            options={GstRegistrationOptions}
          />
          <SelectField
            id="pricing-tax-mode"
            label="Pricing Tax Mode"
            value={draft.pricingTaxMode}
            onChange={(v) => setField("pricingTaxMode", v as PricingTaxMode)}
            options={PricingTaxOptions}
          />
          <SelectField
            id="b2b-enabled"
            label="B2B Enabled"
            value={draft.b2bEnabled}
            onChange={(v) => setField("b2bEnabled", v as TriState)}
            options={TriStateOptions}
          />
          <SelectField
            id="e-invoicing-enabled"
            label="E-Invoicing Enabled"
            value={draft.eInvoicingEnabled}
            onChange={(v) => setField("eInvoicingEnabled", v as TriState)}
            options={TriStateOptions}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Invoicing &amp; Printing</CardTitle>
          <CardDescription className="text-xs">
            The default layout used when printing a bill. Server default is A4; changing it only
            affects printing, never a stored invoice&apos;s figures.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid sm:grid-cols-2 gap-4">
          <SelectField
            id="invoice-print-format"
            label="Invoice Print Format"
            value={draft.invoicePrintFormat}
            onChange={(v) => setField("invoicePrintFormat", v as InvoicePrintFormat)}
            options={InvoicePrintFormatOptions}
          />
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Button size="sm" className="gap-1.5" onClick={handleSave} disabled={!hasChanges || updateMutation.isPending}>
          <Save size={14} />
          {updateMutation.isPending ? "Saving…" : "Save changes"}
        </Button>
        {!hasChanges && !updateMutation.isError && (
          <span className="text-xs text-muted-foreground">No changes to save.</span>
        )}
        <span className="text-xs text-muted-foreground ml-auto">
          Last updated:{" "}
          {profile?.updatedAt
            ? new Date(profile.updatedAt).toLocaleString("en-IN")
            : "never"}
        </span>
      </div>
    </div>
  );
}