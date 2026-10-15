"use client";

import { useState } from "react";
import { InvoiceRegister } from "./invoice-register";
import { UnifiedInvoiceRegister } from "./unified-invoice-register";

/**
 * Invoices workspace (Phase 2.2) — a segmented switch between the frozen
 * invoice register (`InvoiceRegister`) and the unified document register
 * (`UnifiedInvoiceRegister`). Both are read-only STAFF/ADMIN views of the same
 * server; this only chooses which one is shown.
 */
export function InvoicesWorkspace({ basePath }: { basePath: string }) {
  const [view, setView] = useState<"invoices" | "documents">("invoices");

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-lg border bg-card p-1" role="tablist" aria-label="Register view">
        <button
          type="button"
          role="tab"
          aria-selected={view === "invoices"}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            view === "invoices" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => setView("invoices")}
        >
          Invoices
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "documents"}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            view === "documents" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => setView("documents")}
        >
          All documents
        </button>
      </div>

      {view === "invoices" ? <InvoiceRegister basePath={basePath} /> : <UnifiedInvoiceRegister />}
    </div>
  );
}
