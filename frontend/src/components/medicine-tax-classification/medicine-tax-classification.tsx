"use client";

import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  useMedicineTaxClassification,
  useUpdateMedicineTaxClassification,
} from "@/hooks/use-medicine-tax-classification";
import { medicineTaxClassificationError } from "@/services/medicine-tax-classification.service";
import type {
  MedicineTaxability,
  UpdateMedicineTaxClassificationInput,
} from "@/types/medicine-tax-classification";

/**
 * Tax Classification section (Phase 5.4 — HSN/GST foundation).
 *
 * Shown ONLY in the Staff/Admin medicine detail drawer. Until authoritative
 * data is entered the section reads "Tax classification pending client data" —
 * no HSN or GST rate is ever invented, and a plain view never creates a row.
 *
 * Save sends ONLY the fields the user changed; null clears a field back to
 * "pending". Validation on the backend is structural (HSN 4/6/8 digits, rate
 * 0–100) — the system never decides the "right" rate.
 */

const TAXABILITY_OPTIONS: { value: MedicineTaxability; label: string }[] = [
  { value: "PENDING", label: "Not confirmed yet (PENDING)" },
  { value: "TAXABLE", label: "Taxable" },
  { value: "EXEMPT", label: "Exempt" },
  { value: "NIL_RATED", label: "Nil rated" },
  { value: "NON_TAXABLE", label: "Non-taxable" },
];

export function MedicineTaxClassificationSection({ medicineId }: { medicineId: number | null }) {
  const { data: classification, isLoading, isError, error } = useMedicineTaxClassification(medicineId);
  const updateMutation = useUpdateMedicineTaxClassification(medicineId);

  const [hsnCode, setHsnCode] = useState("");
  const [gstRate, setGstRate] = useState("");
  const [cessRate, setCessRate] = useState("");
  const [taxability, setTaxability] = useState<MedicineTaxability>("PENDING");

  const hasSavedData = classification !== undefined && classification !== null;

  useEffect(() => {
    setHsnCode(classification?.hsnCode ?? "");
    setGstRate(classification?.gstRate ?? "");
    setCessRate(classification?.cessRate ?? "");
    setTaxability(classification?.taxability ?? "PENDING");
  }, [classification]);

  const trimmedHsn = hsnCode.trim();

  // Only fields that differ from the server state are sent; empty input and a
  // server that already has nothing produce {} → the save button stays disabled.
  // No value is sent for a field the user never touched.
  const changedFields: UpdateMedicineTaxClassificationInput = {};
  if ((classification?.hsnCode ?? "") !== trimmedHsn) changedFields.hsnCode = trimmedHsn || null;
  if ((classification?.gstRate ?? "") !== gstRate.trim()) {
    changedFields.gstRate =
      gstRate.trim() === "" ? null : Number(gstRate.trim());
  }
  if ((classification?.cessRate ?? "") !== cessRate.trim()) {
    changedFields.cessRate =
      cessRate.trim() === "" ? null : Number(cessRate.trim());
  }
  if ((classification?.taxability ?? "PENDING") !== taxability) changedFields.taxability = taxability;

  const hasChanges = Object.keys(changedFields).length > 0;

  function handleSave() {
    if (!hasChanges) return;
    updateMutation.mutate(changedFields);
  }

  const serverError = updateMutation.isError
    ? medicineTaxClassificationError(updateMutation.error)
    : null;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-semibold">Tax Classification</CardTitle>
          {classification?.taxability && (
            <Badge variant={classification.taxability === "PENDING" ? "outline" : "default"}>
              {classification.taxability}
            </Badge>
          )}
        </div>
        <CardDescription className="text-xs">
          HSN &amp; GST for this medicine. Until the client confirms values, this stays
          <span className="font-medium"> pending</span> — nothing is assumed or auto-assigned.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && (
          <div className="space-y-3">
            <div className="h-9 bg-muted rounded animate-pulse" />
            <div className="h-9 bg-muted rounded animate-pulse" />
          </div>
        )}

        {isError && !classification && (
          <p className="text-xs text-destructive">{medicineTaxClassificationError(error)}</p>
        )}

        {!isLoading && !isError && !hasSavedData && (
          <p className="text-xs text-muted-foreground rounded-md border border-dashed px-3 py-2">
            Tax classification pending client data.
          </p>
        )}

        {!isLoading && !isError && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tax-hsn">HSN Code</Label>
              <Input
                id="tax-hsn"
                value={hsnCode}
                onChange={(e) => setHsnCode(e.target.value.replace(/[^\d]/g, "").slice(0, 8))}
                placeholder="e.g. 3004"
                maxLength={8}
              />
              <p className="text-[11px] text-muted-foreground">4 / 6 / 8 digits — format checked only.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tax-gst-rate">GST Rate (%)</Label>
              <Input
                id="tax-gst-rate"
                inputMode="decimal"
                value={gstRate}
                onChange={(e) => setGstRate(e.target.value)}
                placeholder="e.g. 12"
              />
              <p className="text-[11px] text-muted-foreground">0–100, stored as entered.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tax-cess-rate">Cess Rate (%)</Label>
              <Input
                id="tax-cess-rate"
                inputMode="decimal"
                value={cessRate}
                onChange={(e) => setCessRate(e.target.value)}
                placeholder="e.g. 0"
              />
              <p className="text-[11px] text-muted-foreground">Optional, 0–100.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tax-taxability">Taxability</Label>
              <select
                id="tax-taxability"
                value={taxability}
                onChange={(e) => setTaxability(e.target.value as MedicineTaxability)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              >
                {TAXABILITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-muted-foreground">Defaults to PENDING.</p>
            </div>
          </div>
        )}

        {updateMutation.isSuccess && (
          <div className="rounded-md bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
            Tax classification saved.
          </div>
        )}

        {serverError && (
          <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-xs text-destructive">
            {serverError}
          </div>
        )}

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            className="gap-1.5"
            onClick={handleSave}
            disabled={!hasChanges || updateMutation.isPending}
          >
            <Save size={14} />
            {updateMutation.isPending ? "Saving…" : "Save"}
          </Button>
          {!hasChanges && !updateMutation.isError && (
            <span className="text-[11px] text-muted-foreground">No changes to save.</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}