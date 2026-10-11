"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Download, Loader2, Printer, Send } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useInvoiceById } from "@/hooks/use-invoice";
import { useBusinessProfile } from "@/hooks/use-business-profile";
import { usePdfDownload } from "@/hooks/use-pdf-download";
import { useSendNotification } from "@/hooks/use-send-notification";
import { notificationSendError } from "@/services/notification.service";
import { invoiceByIdError } from "@/services/invoice.service";
import { PrintableInvoice } from "./printable-invoice";
import type { UnifiedInvoiceRegisterItem } from "@/types/invoice";
import type { InvoicePrintFormat } from "@/types/business-profile";
import type {
  NotificationAttemptResult,
  NotificationChannel,
  NotificationReferenceType,
  NotificationStatus,
} from "@/types/notification";

/**
 * Row detail for the unified register (Phase 2.5 / 2.6).
 *
 * ONLINE rows open the frozen invoice with an on-screen print preview in the
 * configured format (default from the Business Profile, switchable here),
 * PDF download and an honest re-send. OFFLINE rows can be re-sent. PURCHASE
 * rows are read-only supplier bills — no recipient is stored, so nothing is
 * offered that cannot actually happen.
 */

const DASH = "—";

const fmtMoney = (value: string | null, currency = "INR") =>
  value === null
    ? DASH
    : `${currency === "INR" ? "₹" : ""}${Number(value).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

const fmtDay = (value: string) => new Date(value).toLocaleDateString("en-IN");

const SOURCE_LABELS: Record<UnifiedInvoiceRegisterItem["source"], string> = {
  ONLINE: "Online invoice",
  OFFLINE: "Counter sale",
  PURCHASE: "Supplier bill",
};

const STATUS_LABELS: Record<NotificationStatus, string> = {
  SENT: "Sent",
  FAILED: "Failed",
  NOT_CONFIGURED: "Not configured — nothing sent",
  PENDING: "Pending",
};

function statusVariant(status: NotificationStatus): "success" | "destructive" | "warning" | "outline" {
  if (status === "SENT") return "success";
  if (status === "FAILED") return "destructive";
  if (status === "NOT_CONFIGURED") return "warning";
  return "outline";
}

const CHANNELS: { value: NotificationChannel; label: string }[] = [
  { value: "EMAIL", label: "Email" },
  { value: "WHATSAPP", label: "WhatsApp" },
  { value: "SMS", label: "SMS" },
];

const PRINT_FORMATS: { value: InvoicePrintFormat; label: string }[] = [
  { value: "A4", label: "A4 sheet" },
  { value: "THERMAL_80", label: "80mm thermal" },
  { value: "DOT_MATRIX", label: "Dot matrix" },
];

function InfoRow({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium text-right break-words">{value && value.trim() ? value : DASH}</span>
    </div>
  );
}

function ResendPanel({
  referenceType,
  referenceId,
}: {
  referenceType: NotificationReferenceType;
  referenceId: number;
}) {
  const [channel, setChannel] = useState<NotificationChannel | "">("");
  const mutation = useSendNotification();
  const results = mutation.data ?? [];

  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="text-sm font-medium">Re-send bill notice</p>
      <p className="text-xs text-muted-foreground">
        Sent to the recipient stored on this document — never re-typed. Each channel reports
        its real outcome (a channel with no provider is never shown as sent).
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Channel"
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
          value={channel}
          onChange={(e) => setChannel(e.target.value as NotificationChannel | "")}
        >
          <option value="">All usable channels</option>
          {CHANNELS.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          disabled={mutation.isPending}
          onClick={() =>
            mutation.mutate({
              referenceType,
              referenceId,
              ...(channel ? { channel } : {}),
            })
          }
        >
          {mutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          {mutation.isPending ? "Sending…" : "Send"}
        </Button>
      </div>

      {mutation.isError && (
        <p className="text-xs text-destructive">{notificationSendError(mutation.error)}</p>
      )}

      {results.length > 0 && (
        <ul className="space-y-1">
          {results.map((r: NotificationAttemptResult) => (
            <li key={`${r.channel}-${r.recordId}`} className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium">{r.channel}</span>
              <span className="text-muted-foreground truncate">{r.recipient}</span>
              <Badge variant={statusVariant(r.status)}>{STATUS_LABELS[r.status]}</Badge>
            </li>
          ))}
        </ul>
      )}

      {mutation.isSuccess && results.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No channel had a usable recipient — nothing was sent.
        </p>
      )}
    </div>
  );
}

export function InvoiceDetailSheet({
  row,
  open,
  onOpenChange,
}: {
  row: UnifiedInvoiceRegisterItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const isOnline = row?.source === "ONLINE";
  const { data: invoice, isLoading, isError, error } = useInvoiceById(isOnline && row ? row.id : null);
  const { data: profile } = useBusinessProfile();
  const { downloading, error: downloadError, download, dismissError } = usePdfDownload();

  const [format, setFormat] = useState<InvoicePrintFormat | null>(null);
  useEffect(() => {
    if (format === null && profile?.invoicePrintFormat) setFormat(profile.invoicePrintFormat);
  }, [profile, format]);

  // Reset the format override whenever a different row is opened.
  useEffect(() => {
    setFormat(null);
    dismissError();
  }, [row?.source, row?.id, dismissError]);

  const effectiveFormat = format ?? "A4";

  const referenceType: NotificationReferenceType | null = useMemo(() => {
    if (!row) return null;
    if (row.source === "ONLINE") return "INVOICE";
    if (row.source === "OFFLINE") return "OFFLINE_SALE";
    return null;
  }, [row]);

  if (!row) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-w-xl">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <SheetTitle className="truncate">{row.documentNumber}</SheetTitle>
            <Badge variant={row.direction === "PURCHASE" ? "warning" : "secondary"}>
              {SOURCE_LABELS[row.source]}
            </Badge>
          </div>
          <SheetDescription>
            {row.direction === "SALE" ? "Sale" : "Purchase"} · {row.counterpartyRole} ·{" "}
            {fmtDay(row.documentDate)} · {fmtMoney(row.amount, row.currency)}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4">
          <div className="space-y-1 rounded-md border p-3">
            <InfoRow label="Document" value={row.documentNumber} />
            <InfoRow label="Date" value={fmtDay(row.documentDate)} />
            <InfoRow label="Status" value={row.status} />
            <InfoRow label={`${row.counterpartyRole === "SUPPLIER" ? "Supplier" : "Buyer"} name`} value={row.counterparty.name} />
            {row.counterparty.email && <InfoRow label="Email" value={row.counterparty.email} />}
            {row.counterparty.phone && <InfoRow label="Phone" value={row.counterparty.phone} />}
            {row.counterparty.gstin && <InfoRow label="GSTIN" value={row.counterparty.gstin} />}
            <InfoRow label="Amount" value={fmtMoney(row.amount, row.currency)} />
          </div>

          {isOnline && isLoading && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={14} className="animate-spin" /> Loading invoice…
            </p>
          )}

          {isOnline && isError && (
            <p className="flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle size={14} /> {invoiceByIdError(error)}
            </p>
          )}

          {isOnline && invoice && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Print format"
                  className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                  value={effectiveFormat}
                  onChange={(e) => setFormat(e.target.value as InvoicePrintFormat)}
                >
                  {PRINT_FORMATS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer size={14} /> Print
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={downloading}
                  onClick={() => {
                    dismissError();
                    void download({
                      url: `/invoices/${row.id}/pdf`,
                      fallbackFilename: `${invoice.invoiceNumber}.pdf`,
                    });
                  }}
                >
                  {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                  {downloading ? "Downloading…" : "Download PDF"}
                </Button>
              </div>
              {downloadError && <p className="text-xs text-destructive">{downloadError}</p>}

              {/* Off-screen print surface — only this lands on paper. */}
              <PrintableInvoice invoice={invoice} format={effectiveFormat} />
            </>
          )}

          {referenceType ? (
            <ResendPanel referenceType={referenceType} referenceId={row.id} />
          ) : (
            <p className="rounded-md border p-3 text-xs text-muted-foreground">
              Supplier bills store no notification recipient, so no re-send is offered here.
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
