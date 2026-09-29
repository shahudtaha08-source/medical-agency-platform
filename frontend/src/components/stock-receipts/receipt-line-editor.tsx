"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { LineMedicineResolver } from "@/components/stock-receipts/line-medicine-resolver";
import { formatDate, formatMoney } from "@/components/stock-receipts/receipt-format";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import type { LineMedicineSuggestion, ReceiptIssue, ReceiptItem } from "@/types/stock-receipt";

/**
 * The per-line correction form.
 *
 * NUMBERS ARE HELD AS RAW STRINGS in the draft and coerced once, on save. A
 * `type="number"` input wired straight to a number state re-renders "13." as
 * "13" mid-typing, which silently changes a rate the reviewer is still typing.
 *
 * SELLING PRICE IS REQUIRED AND CANNOT BE INFERRED. A supplier bill prints the
 * supplier's own rates; the price THIS shop will sell at is a business decision,
 * so it is never defaulted to the MRP or the purchase rate behind the
 * reviewer's back. The field is called out explicitly for that reason.
 */

export interface ReceiptLineDraft {
  lineNumber: number;
  medicineId: number | null;
  medicine: LineMedicineSuggestion | null;
  productName: string;
  quantity: string;
  freeQuantity: string;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  mrp: string;
  purchaseRate: string;
  sellingPrice: string;
  discountPercent: string;
  taxRate: string;
  lineTotal: string;
}

const num = (value: string | number | null | undefined): string =>
  value == null || value === "" ? "" : String(value);

const dateInput = (value: string | null | undefined): string =>
  value ? new Date(value).toISOString().slice(0, 10) : "";

/** Seed a draft from the server's reviewed values. */
export function draftFromItem(item: ReceiptItem, medicine: LineMedicineSuggestion | null): ReceiptLineDraft {
  return {
    lineNumber: item.lineNumber,
    medicineId: item.medicineId,
    medicine,
    productName: item.productName ?? "",
    quantity: num(item.quantity),
    freeQuantity: num(item.freeQuantity),
    batchNumber: item.batchNumber ?? "",
    mfgDate: dateInput(item.mfgDate),
    expiryDate: dateInput(item.expiryDate),
    mrp: num(item.mrp),
    purchaseRate: num(item.purchaseRate),
    sellingPrice: num(item.sellingPrice),
    discountPercent: num(item.discountPercent),
    taxRate: num(item.taxRate),
    lineTotal: num(item.lineTotal),
  };
}

/** Parse a draft into the API shape, or return the reason it is not ready. */
export function draftProblem(draft: ReceiptLineDraft): string | null {
  if (draft.medicineId == null) return "Select the Master Medicine for this line.";
  if (draft.batchNumber.trim() === "") return "Batch number is required for stock traceability.";
  if (draft.quantity.trim() === "") return "Quantity is required.";
  const qty = Number(draft.quantity);
  if (!Number.isInteger(qty) || qty <= 0) return "Quantity must be a whole number above zero.";
  if (draft.freeQuantity.trim() !== "") {
    const free = Number(draft.freeQuantity);
    if (!Number.isInteger(free) || free < 0) return "Free quantity must be zero or a whole number.";
  }
  if (draft.expiryDate.trim() === "") return "Expiry date is required.";
  if (draft.mrp.trim() === "") return "MRP is required — leaving it empty fills it from the catalogue.";
  const mrp = Number(draft.mrp);
  if (!Number.isFinite(mrp) || mrp <= 0) return "MRP must be greater than zero.";
  if (draft.purchaseRate.trim() === "") return "Purchase rate is required to post batch value.";
  const rate = Number(draft.purchaseRate);
  if (!Number.isFinite(rate) || rate <= 0) return "Purchase rate must be greater than zero.";
  if (rate > mrp) return "Purchase rate cannot be higher than the MRP.";
  if (draft.sellingPrice.trim() === "") {
    return "Enter the price this batch will be sold at — a supplier bill does not carry it.";
  }
  const selling = Number(draft.sellingPrice);
  if (!Number.isFinite(selling) || selling <= 0) return "Selling price must be greater than zero.";
  return null;
}

/** Numeric field that only sends a value when it parses cleanly. */
function numberField(
  id: string,
  label: string,
  value: string,
  onChange: (v: string) => void,
  opts: { required?: boolean; step?: string; hint?: string; disabled?: boolean } = {},
) {
  const parsed = value.trim() === "" ? null : Number(value);
  const invalid = value.trim() !== "" && !Number.isFinite(parsed as number);
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>
        {label}
        {opts.required && <span className="text-destructive"> *</span>}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        step={opts.step ?? "0.01"}
        value={value}
        disabled={opts.disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {invalid && <p className="text-xs text-destructive">Must be a number.</p>}
      {!invalid && opts.hint && <p className="text-xs text-muted-foreground">{opts.hint}</p>}
    </div>
  );
}

export function ReceiptLineEditor({
  item,
  draft,
  onChange,
  issues,
  disabled,
  onConfirmMedicine,
  confirmingMedicine,
}: {
  item: ReceiptItem;
  draft: ReceiptLineDraft;
  onChange: (patch: Partial<ReceiptLineDraft>) => void;
  issues: ReceiptIssue[];
  disabled: boolean;
  onConfirmMedicine: (medicineId: number) => void;
  confirmingMedicine: boolean;
}) {
  const idPrefix = `sr-line-${item.lineNumber}`;
  const errors = issues.filter((i) => i.severity === "ERROR");
  const warnings = issues.filter((i) => i.severity === "WARNING");

  return (
    <div className="space-y-4">
      {/* ---- Machine output, shown for comparison only ---- */}
      {item.extractedRawLine && (
        <div className="rounded-md border bg-muted/30 px-3 py-2.5">
          <p className="text-xs font-medium text-muted-foreground">
            As read from the bill (never overwritten)
          </p>
          <p className="mt-1 font-mono text-xs break-all">{item.extractedRawLine}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>name: {item.extractedProductName ?? "—"}</span>
            <span>qty: {num(item.extractedQuantity) || "—"}</span>
            <span>batch: {item.extractedBatchNumber ?? "—"}</span>
            <span>mrp: {num(item.extractedMrp) || "—"}</span>
            <span>rate: {num(item.extractedPurchaseRate) || "—"}</span>
            <span>expiry: {formatDate(item.extractedExpiryDate)}</span>
          </div>
          {item.fieldConfidence && Object.keys(item.fieldConfidence).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {Object.entries(item.fieldConfidence).map(([field, confidence]) => (
                <span
                  key={field}
                  className={
                    confidence < 0.7
                      ? "rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-700 dark:bg-amber-950 dark:text-amber-400"
                      : "rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  }
                >
                  {field} {Math.round(confidence * 100)}%
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---- Medicine ---- */}
      <div className="space-y-1">
        <Label>Master Medicine</Label>
        <LineMedicineResolver
          item={item}
          selected={draft.medicine}
          onConfirm={onConfirmMedicine}
          disabled={disabled}
          isPending={confirmingMedicine}
        />
      </div>

      {/* ---- Values ---- */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-name`}>Product name</Label>
          <Input
            id={`${idPrefix}-name`}
            value={draft.productName}
            disabled={disabled}
            onChange={(e) => onChange({ productName: e.target.value })}
          />
        </div>
        {numberField(`${idPrefix}-qty`, "Quantity", draft.quantity, (v) => onChange({ quantity: v }), {
          required: true,
          step: "1",
          disabled,
        })}
        {numberField(`${idPrefix}-free`, "Free qty", draft.freeQuantity, (v) => onChange({ freeQuantity: v }), {
          step: "1",
          hint: "Free goods also become sellable stock.",
          disabled,
        })}
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-batch`}>
            Batch no<span className="text-destructive"> *</span>
          </Label>
          <Input
            id={`${idPrefix}-batch`}
            value={draft.batchNumber}
            disabled={disabled}
            onChange={(e) => onChange({ batchNumber: e.target.value })}
          />
        </div>
        {numberField(`${idPrefix}-mrp`, "MRP", draft.mrp, (v) => onChange({ mrp: v }), {
          required: true,
          hint: "Left empty, it is filled from the Master Medicine.",
          disabled,
        })}
        {numberField(`${idPrefix}-rate`, "Purchase rate", draft.purchaseRate, (v) => onChange({ purchaseRate: v }), {
          required: true,
          disabled,
        })}
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-selling`}>
            Selling price<span className="text-destructive"> *</span>
          </Label>
          <Input
            id={`${idPrefix}-selling`}
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={draft.sellingPrice}
            disabled={disabled}
            onChange={(e) => onChange({ sellingPrice: e.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            The price this batch sells at. A supplier bill does not carry it, so it is never guessed.
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-expiry`}>
            Expiry<span className="text-destructive"> *</span>
          </Label>
          <Input
            id={`${idPrefix}-expiry`}
            type="date"
            value={draft.expiryDate}
            disabled={disabled}
            onChange={(e) => onChange({ expiryDate: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-mfg`}>Mfg date</Label>
          <Input
            id={`${idPrefix}-mfg`}
            type="date"
            value={draft.mfgDate}
            disabled={disabled}
            onChange={(e) => onChange({ mfgDate: e.target.value })}
          />
        </div>
        {numberField(`${idPrefix}-line-total`, "Line total", draft.lineTotal, (v) => onChange({ lineTotal: v }), {
          disabled,
        })}
        {numberField(`${idPrefix}-tax`, "Tax %", draft.taxRate, (v) => onChange({ taxRate: v }), {
          step: "0.01",
          disabled,
        })}
      </div>

      {/* ---- Server issues for this line ---- */}
      {errors.length > 0 && (
        <ul className="space-y-1">
          {errors.map((issue, i) => (
            <li key={`${issue.code}-${i}`} className="flex items-start gap-2 text-xs text-destructive">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {issue.message}
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="space-y-1">
          {warnings.map((issue, i) => (
            <li key={`${issue.code}-${i}`} className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {issue.message}
            </li>
          ))}
        </ul>
      )}
      {errors.length === 0 && warnings.length === 0 && (
        <p className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={13} />
          This line passes every rule. Parsed values: {formatMoney(draft.purchaseRate || null)} per
          unit, expiry {formatDate(draft.expiryDate || null)}.
        </p>
      )}
    </div>
  );
}
