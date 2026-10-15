"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { useCreateManualStockReceipt } from "@/hooks/use-stock-receipts";
import { useAllSuppliers } from "@/hooks/use-suppliers";
import { stockReceiptUploadError } from "@/services/stock-receipts.service";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CreateManualReceiptInput, ReceiptItemInput } from "@/types/stock-receipt";

/**
 * Manual bill entry — for a supplier that sends a bill on WhatsApp, or when a
 * scan cannot be read at all.
 *
 * The saving is NOT approval. Creating a manual receipt drops it straight into
 * review, exactly like an upload, and it still has to be corrected and sent to
 * the owner. That is why the button says "Save for review" and the copy says so.
 *
 * A manual receipt has no document, so there is no `extracted*` evidence to
 * show and the lines are entered as-is. Medicines are still NOT chosen here:
 * the shortlist needs the bill's own product text, so the medicine is resolved
 * on the review screen where the matcher can be pointed at the right line.
 */

interface ManualLine {
  key: number;
  productName: string;
  quantity: string;
  freeQuantity: string;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  mrp: string;
  purchaseRate: string;
  sellingPrice: string;
  lineTotal: string;
}

let lineKey = 0;
const blankLine = (): ManualLine => ({
  key: ++lineKey,
  productName: "",
  quantity: "",
  freeQuantity: "",
  batchNumber: "",
  mfgDate: "",
  expiryDate: "",
  mrp: "",
  purchaseRate: "",
  sellingPrice: "",
  lineTotal: "",
});

export function StockReceiptManualEntry({ basePath }: { basePath: string }) {
  const router = useRouter();
  const { data: suppliers } = useAllSuppliers();
  const create = useCreateManualStockReceipt();

  const [supplierId, setSupplierId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [grandTotal, setGrandTotal] = useState("");
  const [lines, setLines] = useState<ManualLine[]>([blankLine()]);
  const [error, setError] = useState<string | null>(null);

  function patch(key: number, patchFields: Partial<ManualLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patchFields } : l)));
  }

  function remove(key: number) {
    setLines((prev) => (prev.length === 1 ? prev : prev.filter((l) => l.key !== key)));
  }

  const problems = lines
    .map((line) => {
      if (!line.productName.trim()) return `A line has no product name.`;
      const qty = Number(line.quantity);
      if (!Number.isInteger(qty) || qty <= 0) return `“${line.productName}” needs a whole quantity above zero.`;
      if (!line.batchNumber.trim()) return `“${line.productName}” needs a batch number.`;
      if (!line.expiryDate) return `“${line.productName}” needs an expiry date.`;
      if (!Number.isFinite(Number(line.mrp)) || Number(line.mrp) <= 0) {
        return `“${line.productName}” needs an MRP above zero.`;
      }
      if (!Number.isFinite(Number(line.purchaseRate)) || Number(line.purchaseRate) <= 0) {
        return `“${line.productName}” needs a purchase rate above zero.`;
      }
      if (!Number.isFinite(Number(line.sellingPrice)) || Number(line.sellingPrice) <= 0) {
        return `“${line.productName}” needs the price this batch will sell at.`;
      }
      return null;
    })
    .filter((p): p is string => p !== null);

  const headerProblem = !supplierId
    ? "Choose the supplier this bill came from."
    : !invoiceNumber.trim()
      ? "Enter the supplier's invoice number."
      : !invoiceDate
        ? "Enter the invoice date."
        : null;

  const ready = headerProblem === null && problems.length === 0;

  function handleSubmit() {
    setError(null);
    if (headerProblem) {
      setError(headerProblem);
      return;
    }
    if (problems.length > 0) {
      setError(problems[0]);
      return;
    }
    const items: ReceiptItemInput[] = lines.map((line, index) => ({
      // The backend keys lines by a 1-indexed line number, so a manual entry
      // has to number its own rows exactly the way the bill does.
      lineNumber: index + 1,
      productName: line.productName.trim(),
      quantity: Number(line.quantity),
      ...(line.freeQuantity.trim() ? { freeQuantity: Number(line.freeQuantity) } : {}),
      batchNumber: line.batchNumber.trim(),
      ...(line.mfgDate ? { mfgDate: line.mfgDate } : {}),
      expiryDate: line.expiryDate,
      mrp: Number(line.mrp),
      purchaseRate: Number(line.purchaseRate),
      sellingPrice: Number(line.sellingPrice),
      ...(line.lineTotal.trim() ? { lineTotal: Number(line.lineTotal) } : {}),
    }));
    const input: CreateManualReceiptInput = {
      supplierId: Number(supplierId),
      invoiceNumber: invoiceNumber.trim(),
      invoiceDate,
      ...(grandTotal.trim() ? { grandTotal: Number(grandTotal) } : {}),
      items,
    };
    create.mutate(input, {
      onSuccess: (receipt) => router.push(`${basePath}/${receipt.id}`),
      onError: (err) => setError(stockReceiptUploadError(err)),
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-1" onClick={() => router.push(basePath)}>
          <ArrowLeft size={14} /> All bills
        </Button>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Enter a bill by hand</h1>
        <p className="text-sm text-muted-foreground">
          For bills that arrive by message, or a scan that could not be read. This saves a receipt
          for review — it does not add any stock.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Bill details</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="m-supplier">
              Supplier<span className="text-destructive"> *</span>
            </Label>
            <select
              id="m-supplier"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Choose a supplier…</option>
              {suppliers?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.gstin ? ` · ${s.gstin}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="m-invoice">
              Invoice number<span className="text-destructive"> *</span>
            </Label>
            <Input
              id="m-invoice"
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="m-invoice-date">
              Invoice date<span className="text-destructive"> *</span>
            </Label>
            <Input
              id="m-invoice-date"
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="m-total">Bill total</Label>
            <Input
              id="m-total"
              type="number"
              inputMode="decimal"
              step="0.01"
              value={grandTotal}
              onChange={(e) => setGrandTotal(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Lines</CardTitle>
              <CardDescription>
                Type the product exactly as the bill prints it. Choosing the Master Medicine happens
                on the review screen, where the matcher can be pointed at each line.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={() => setLines((p) => [...p, blankLine()])}>
              <Plus size={14} /> Add a line
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {lines.map((line, index) => (
            <div key={line.key} className="rounded-md border p-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Line {index + 1}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => remove(line.key)}
                  disabled={lines.length === 1}
                >
                  <Trash2 size={14} /> Remove
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor={`m-${line.key}-name`}>
                    Product name<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id={`m-${line.key}-name`}
                    value={line.productName}
                    onChange={(e) => patch(line.key, { productName: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-qty`}>
                    Quantity<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id={`m-${line.key}-qty`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step="1"
                    value={line.quantity}
                    onChange={(e) => patch(line.key, { quantity: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-free`}>Free qty</Label>
                  <Input
                    id={`m-${line.key}-free`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step="1"
                    value={line.freeQuantity}
                    onChange={(e) => patch(line.key, { freeQuantity: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-batch`}>
                    Batch no<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id={`m-${line.key}-batch`}
                    value={line.batchNumber}
                    onChange={(e) => patch(line.key, { batchNumber: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-mfg`}>Mfg date</Label>
                  <Input
                    id={`m-${line.key}-mfg`}
                    type="date"
                    value={line.mfgDate}
                    onChange={(e) => patch(line.key, { mfgDate: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-expiry`}>
                    Expiry<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id={`m-${line.key}-expiry`}
                    type="date"
                    value={line.expiryDate}
                    onChange={(e) => patch(line.key, { expiryDate: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-mrp`}>
                    MRP<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id={`m-${line.key}-mrp`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={line.mrp}
                    onChange={(e) => patch(line.key, { mrp: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-rate`}>
                    Purchase rate<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id={`m-${line.key}-rate`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={line.purchaseRate}
                    onChange={(e) => patch(line.key, { purchaseRate: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-selling`}>
                    Selling price<span className="text-destructive"> *</span>
                  </Label>
                  <Input
                    id={`m-${line.key}-selling`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={line.sellingPrice}
                    onChange={(e) => patch(line.key, { sellingPrice: e.target.value })}
                  />
                  <p className="text-xs text-muted-foreground">
                    A supplier bill does not carry this. It is a decision, not a reading.
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`m-${line.key}-total`}>Line total</Label>
                  <Input
                    id={`m-${line.key}-total`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={line.lineTotal}
                    onChange={(e) => patch(line.key, { lineTotal: e.target.value })}
                  />
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {error && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={handleSubmit} disabled={create.isPending || !ready}>
          {create.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          {create.isPending ? "Saving…" : "Save for review"}
        </Button>
        {!ready && (
          <span className="text-xs text-muted-foreground">
            {headerProblem ?? `${problems.length} line${problems.length === 1 ? "" : "s"} still need attention.`}
          </span>
        )}
      </div>
    </div>
  );
}
