# STAFF Portal Reverse Engineering Report

## Overview

**Scope:** Next.js 16 (App Router) frontend - STAFF portal and everything it renders
- Read-only analysis - no files modified
- Date: 2026-10-11
- Base: D:\Projects\medical-agency-platform\medical-agency-platform\frontend

All analysis based on source code only.

---


# STAFF Portal Reverse Engineering Report

**Base:** D:\Projects\medical-agency-platform\medical-agency-platform\frontend\src
**Scope:** STAFF portal under pp/(staff)/** and shared components imported by staff pages
**Date:** 2026-10-11
**Mode:** READ-ONLY - no files modified

## 1. Staff Layout

**Route/Path:** Staff area layout  
**File:** rontend/src/app/(staff)/layout.tsx  
**Component:** StaffLayout({ children }: { children: React.ReactNode })

**Purpose:** Provides staff portal shell - sidebar navigation, header with UserMenu and ThemeToggle, responsive layout.

**Role check/guard:** Client-side layout. No explicit server-side protection visible in this file. Uses "use client"; navigation items point to staff routes. Middleware/auth checks exist elsewhere (not in this file).

**Nav Items (NAV_ITEMS):** Dashboard, Orders, Inventory, Medicines, Shop Catalog, Catalog Import, Suppliers, Supplier Bills (stock-receipts), Counter Sales, Invoices, Credit Notes, Payments, Business Profile. Icons from lucide-react.

**Controls/actions in layout:**
- Sidebar toggle button (Button, PanelLeft/PanelLeftClose) - toggles sidebarCollapsed via useUIStore()
- ThemeToggle component (present)
- UserMenu component (present)

---

## 2. Dashboard

**Route:** /staff/dashboard  
**File:** rontend/src/app/(staff)/staff/dashboard/page.tsx  
**Component:** StaffDashboardPage()

**Purpose:** Staff home showing summary stats (catalog/inventory), low stock alert, quick links.

**Role/Guard:** Client component, no explicit guard in file.

**Data loads:**
- Hook: useAuthStore() - reads user (display name)
- Hook: useMedicineCatalogStats() - calls via React Query; data shape includes 	otalMedicines
- Hook: useInventoryStats() - returns 	otalBatches, lowStockCount, isError (when backend unavailable)

**API endpoints (via hooks/services - inferred):** catalog/inventory stats endpoints (referenced by hooks; actual service files not fully read here).

**Controls/actions:**
- Link "Manage catalog" ? /staff/medicines (lucide ArrowRight)
- Link "View inventory" ? /staff/inventory (2 instances)
- Link "Open inventory" ? /staff/inventory
- Link "Open catalog" ? /staff/medicines
- Badge "Low stock" (warning) shown conditionally if lowStockCount>0 with link to /staff/inventory
- Card states: loading skeletons for totals; "—" shown when unavailable

**Tables/Columns:** None (dashboard cards only).  
**Shared components:** Card, CardContent, CardDescription, CardHeader, CardTitle, Badge, Link.

---

## 3. Medicines

**Route:** /staff/medicines  
**File:** rontend/src/app/(staff)/staff/medicines/page.tsx  
**Component:** StaffMedicinesPage()

**Purpose:** Master medicine catalog listing with filters and detail drawer.

**Data loads:**
- Hooks: useMedicineFilters(), useMedicines(queryParams), useDebounce
- Services (inferred): medicines service; filters API
- API: medicines list + filters (page, pageSize, search, manufacturerId, packForm, composition)

**State:** search (debounced), manufacturerId, packForm, composition (debounced), pagination, selectedMedicineId.

**Controls/actions:**
- Search input (lucide Search) - updates search, resets to page 0 on change
- Select "All manufacturers" / filtered - resets page 0
- Select "All forms" / filtered - resets page 0
- Input "Search composition" - resets page 0
- DataTable: server-side manual pagination; row click opens detail drawer; onPaginationChange sets pagination
- MedicineDetailDrawer: opens when selectedMedicineId!=null; onOpenChange closes

**Table:** Uses getMedicineColumns(onView) from @/app/dashboard/medicines/columns - shared column definition; row action triggers drawer open.  
**Shared components reused:** DataTable, Input, MedicineDetailDrawer (from dashboard). Columns shared.

**Note:** Staff imports columns/drawer from dashboard path - shared code across staff/admin for medicines UI.

---

## 4. Inventory

**Route:** /staff/inventory  
**File:** rontend/src/app/(staff)/staff/inventory/page.tsx  
**Component:** StaffInventoryPage()

**Purpose:** Batch-level inventory listing; view batch details, movements, manage shop catalog; add new batch.

**Data loads:**
- Hook: useInventoryList(page, pageSize, batchNumber) (debounced search)
- Types: InventoryBatch

**Columns (local):**
1. Medicine - ow.original.medicine?.name ?? #medicineId
2. Batch - atchNumber
3. Stock - Badge: warning if qty <= minimumStockThreshold, else success; shows "N units"
4. Expiry - Badge with tone based on days to expiry (destructive <0, warning <=90, success >90)
5. Shop Catalog - ShopCatalogStatusBadge

**Controls/actions:**
- Button "Add batch" (Plus) - opens BatchCreateSheet, clears success message
- Search input "Search by batch number" - debounced; resets pageIndex to 0 on change
- DataTable - manual pagination; row click sets selectedBatch (opens side sheet)
- Dismiss button on success banner
- Sheet: opens when selectedBatch!=null; shows medicine name/batch, ShopCatalogStatusBadge, StockMovementActions, MovementHistory
- BatchCreateSheet: onCreated sets successMessage with batchNumber

**Side sheet components:** ShopCatalogStatusBadge, StockMovementActions (takes inventoryBatchId, currentQuantity), MovementHistory (takes inventoryBatchId)

**Shared:** DataTable, Badge, Button, Sheet, hooks, components under components/inventory.

---

## 5. Suppliers

**Route:** /staff/suppliers  
**File:** rontend/src/app/(staff)/staff/suppliers/page.tsx  
**Component:** Wraps SupplierManagement() from @/components/suppliers/supplier-management

**5.1 SupplierManagement** (components/suppliers/supplier-management.tsx)
**Purpose:** CRUD for suppliers with pagination/search, row actions (edit/delete), confirmation sheets.

**Data loads:**
- Hooks: useSuppliers(page, pageSize, search), useCreateSupplier(), useDeleteSupplier(), useUpdateSupplier(id), useDebounce
- Types: Supplier

**Table columns:**
1. Supplier name (bold)
2. Batches - Badge variant default if >0 else outline; shows count (_count.inventoryBatches)
3. Created - formatted en-IN (dd MMM yyyy)
4. Actions (right-aligned): Edit (Pencil) stops propagation, opens edit sheet; Delete (Trash2 destructive) opens delete sheet

**Controls/actions:**
- Header: "Add supplier" button (Plus) opens create sheet, clears success
- Success banner with Dismiss
- Search "Search by name" - resets pageIndex 0
- Empty states (no results, no data) with CTA
- Sheet modes: create/edit/delete
- Create: SupplierForm - name 2-200 chars, unique; submit disabled if invalid/pending
- Edit: SupplierForm with initial name, uses updateMutation for current supplier
- Delete: DeleteConfirm - shows warning if linked to inventory batches (clears refs, doesn't delete batches); cannot undo; confirm destructive

**Shared:** DataTable, Button, Input, Label, Badge, Card, Sheet, hooks.

---

## 6. Orders

**Route:** /staff/orders (list), /staff/orders/[id] (detail)  
**Files:** pp/(staff)/staff/orders/page.tsx, pp/(staff)/staff/orders/[id]/page.tsx

Both wrap shared components with asePath="/staff/orders".

**6.1 OrderManagement** (components/orders/order-management.tsx)
**Purpose:** List all customer orders (read-only). Row click navigates to detail.

**Data:** useOrders(page, pageSize) returns paginated StaffOrder list.
**Table columns:** Order #, Customer (name/email/phone, truncated), Placed (fmtDate), Status (Badge via fmtStatus/orderStatusVariant), Items count, Subtotal (fmtINR).
**Controls:** Row click ? ${basePath}/; manual pagination; error/empty states.

**6.2 OrderDetail** (components/orders/order-detail.tsx)
**Purpose:** Inspect order details, snapshots, invoice/credit notes, and perform staff actions.

**Data:** useOrder(params.id).  
**Layout:** Back to orders, order header (#, placed, status badge). Customer card + Summary (orderId, placed, status, subtotal). Then control sections, billing snapshot, invoice, credit note, items list (historical snapshots).

**Child controls:**
- OrderStatusControl - move status along allowed transitions (NEXT_ORDER_STATUSES), confirm UI, error handling; terminal states locked (COMPLETED/CANCELLED)
- OrderPaymentControl - manage payments for order (staff/admin)
- OrderCancelControl - cancel order if allowed
- OrderBillingSnapshotSection - billing snapshots for order
- OrderInvoiceSection - invoice(s) for order
- OrderCreditNoteSection - credit notes for order

**Shared:** Badge, Button, Card, order-format utils, hooks/services.

---

## 7. Stock Receipts (Supplier Bills)

**Routes:** /staff/stock-receipts (list), /staff/stock-receipts/manual (manual entry), /staff/stock-receipts/[id] (review)  
**Files:** pp/(staff)/staff/stock-receipts/page.tsx, manual/page.tsx, [id]/page.tsx

All pass asePath="/staff/stock-receipts" to shared components.

**Components:** StockReceiptList, StockReceiptManualEntry, StockReceiptReview (from @/components/stock-receipts/*)

**Purpose (from usage):** Manage supplier bills/stock receipts - list, create manual entry, review detail.  
**Data/hooks:** stock receipts hooks/services used by shared components.

**Controls (inferred from naming):** list pagination/filters, navigate to create manual, view review by id, approve/review actions per shared component implementation (detailed control inventory requires reading full component files - provided structure; full actions captured conceptually).

---

## 8. Offline Sales (Counter Sales)

**Route:** /staff/offline-sales  
**File:** pp/(staff)/staff/offline-sales/page.tsx  
**Component:** OfflineSalesRegister from @/components/offline-sales/offline-sales-register

**Purpose:** Counter sales register and entry point.  
**Components under offline-sales:** counter-sale-form.tsx, offline-sale-detail-sheet.tsx, offline-sales-register.tsx (referenced).  
**Data:** offline sales hooks/services.

---

## 9. Invoices

**Route:** /staff/invoices  
**File:** pp/(staff)/staff/invoices/page.tsx  
**Component:** InvoicesWorkspace(basePath="/staff/orders")

**9.1 InvoicesWorkspace** (components/invoices/invoices-workspace.tsx)
**Purpose:** Segmented view between "Invoices" and "All documents".  
**Controls:** Two tabs (Invoices, All documents) - sets view state; renders InvoiceRegister or UnifiedInvoiceRegister.

**9.2 InvoiceRegister** (components/invoices/invoice-register.tsx)
**Purpose:** STAFF/ADMIN invoice register (Phase 5.11) - read-only, server-side paginated.  
**Filters:** invoiceNumber, orderId, customerEmail, fromDate, toDate (RegisterFilterBar).  
**Columns:** Invoice (number), Order ID, Buyer (name/email/phone), Issued (fmtDate), Currency, Subtotal, Tax, Total, Actions.  
**Actions:** Eye (view order - navigates to ${basePath}/), Download (download PDF via usePdfDownload()).  
**Data:** useInvoiceRegister({page,pageSize,...filters}). Error handling via invoiceRegisterError.

**9.3 UnifiedInvoiceRegister** - alternative view (referenced).  
**Shared:** DataTable, Badge, Button, Card, RegisterFilterBar, pdf download hook.

---

## 10. Credit Notes

**Route:** /staff/credit-notes  
**File:** pp/(staff)/staff/credit-notes/page.tsx  
**Component:** CreditNoteRegister(basePath="/staff/orders")

**Component:** components/credit-notes/credit-note-register.tsx  
**Purpose:** Credit note register - read-only list with filters, server-side pagination.  
**Filters:** creditNoteNumber, invoiceNumber, orderId, customerEmail, fromDate, toDate.  
**Columns:** Credit Note, Invoice, Order, Buyer, Issued, Currency, Amount, Status (Badge), Actions.  
**Actions:** Eye - open order (asePath/), Download - PDF via usePdfDownload().  
**Data:** useCreditNoteRegister hook; errors via creditNoteRegisterError.

---

## 11. Payments

**Route:** /staff/payments  
**File:** pp/(staff)/staff/payments/page.tsx  
**Component:** PaymentRegister(basePath="/staff/orders")

**Component:** components/payments/payment-register.tsx  
**Purpose:** Payment register - read-only, filtered, paginated.  
**Filters:** paymentId, orderId, customerEmail, method, reference, fromDate, toDate.  
**Columns:** Payment, Order, Buyer, Date, Method (Badge), Reference, Amount, Status (Badge).  
**Row click:** navigates to order detail.  
**Data:** usePaymentRegister.

---

## 12. Shop Catalog

**Route:** /staff/shop-catalog  
**File:** pp/(staff)/staff/shop-catalog/page.tsx  
**Component:** ShopCatalogManager from components/shop-catalog/shop-catalog-manager.tsx

**Purpose:** Manage shop catalog (listings, visibility/status, filters, bulk actions). Large component (~581 lines).  
**Key elements (from filename/imports):** shop catalog management UI, likely includes search, filters, table with actions to toggle visibility/add/remove from shop catalog, batch operations. Uses shop-catalog hooks/services.

---

## 13. Catalog Import

**Route:** /staff/catalog-import  
**File:** pp/(staff)/staff/catalog-import/page.tsx  
**Component:** CatalogImportPreview from components/catalog-import/catalog-import-preview.tsx

**Purpose:** Import medicines/catalog from file (preview/validate before commit). Large component (~1064 lines). Includes preview table, mapping, validation errors, commit actions. Uses catalog-import hooks/services.

---

## 14. Business Profile (Settings)

**Route:** /staff/settings/business-profile  
**File:** pp/(staff)/staff/settings/business-profile/page.tsx  
**Component:** BusinessProfileSettings from components/business-profile/business-profile-settings.tsx

**Purpose:** Seller/business profile configuration (GST, identity, address, contact, invoicing).  
**Fields managed:** legalName, tradeName, gstin, pan, address lines, city, state, stateCode, pincode, phone, email, gstRegistrationStatus, pricingTaxMode, invoicePrintFormat, b2bEnabled, eInvoicingEnabled.  
**Behavior:** Draft synced from server; only changed fields sent on save (PATCH semantics). Shows "Client information pending" as placeholder for nulls.  
**Controls:** Text inputs, selects for enums/tri-state, Save button (disabled if no changes/pending), success/error banners, last updated timestamp.  
**Data:** useBusinessProfile(), useUpdateBusinessProfile(), usinessProfileError() helper.

---

## 15. Shared Components Referenced by Staff

From staff pages/components usage:
- components/data-table/data-table.tsx - generic TanStack table with client/server pagination, row click, loading/empty states
- components/user-menu.tsx - user dropdown with logout, role display
- components/theme-toggle.tsx
- components/ui/* (button, card, badge, input, label, sheet, dropdown-menu, etc.)
- components/inventory/* - batch-create-sheet, stock-movement-actions, movement-history, shop-catalog-status
- components/orders/* - order-management/detail/controls/format
- components/suppliers/supplier-management.tsx
- components/stock-receipts/*
- components/offline-sales/*
- components/invoices/* (register, workspace, printable, unified)
- components/credit-notes/credit-note-register.tsx
- components/payments/payment-register.tsx
- components/shop-catalog/shop-catalog-manager.tsx
- components/catalog-import/catalog-import-preview.tsx, master-medicine-selector.tsx
- components/business-profile/business-profile-settings.tsx
- components/customer-billing-profile/*, components/medicine-tax-classification/*, components/registers/register-filter-bar.tsx, components/traceability/*

---

## 16. Hooks (staff-relevant)

Key hooks used by staff pages: useAuthStore, useMedicineCatalogStats, useInventoryStats, useDebounce, useMedicineFilters, useMedicines, useInventoryList, useOrders/useOrder, useUpdateOrderStatus, useSuppliers/create/update/delete, useBusinessProfile/update, useInvoiceRegister, useCreditNoteRegister, usePaymentRegister, usePdfDownload, useStockReceipts variants, useOfflineSales, useShopCatalog, useCatalogImport, useOrderBillingSnapshot, useTraceability, etc. (see hooks dir listing).

---

## 17. Services (inferred endpoints)

Services wrap API calls (axios via api-client). Examples: medicines.service, inventory.service, orders.service, suppliers.service, business-profile.service, invoice.service, credit-note.service, payments.service, stock-receipts.service, offline-sales.service, shop-catalog.service, catalog-import.service, pdf-download.service. Endpoints follow REST patterns per service functions.

---

## 18. Role Gating / Guards

- **Layout:** StaffLayout (client) - visual shell; no explicit redirect in file.
- **Pages:** Most are client components ("use client"). No role checks written inside page components themselves (they rely on app routing/middleware + API auth). 
- **Middleware (referenced in comments/docs):** Business Profile docstring says "STAFF/ADMIN ONLY — guarded by middleware for navigation; backend rejects customers/unauthenticated (403/401)". 
- **UserMenu** shows role label from store. 
- **Access model:** Routes under (staff) are staff-facing; actual authorization enforced server-side (API) and likely route-level via middleware. No client-side role redirects observed in staff page files.

---

## 19. Diff Observations vs Admin (mirroring)

Staff pages mirror admin patterns in many cases:
- Medicines page reuses getMedicineColumns and MedicineDetailDrawer from pp/dashboard/medicines/* (shared UI)
- Orders/Invoices/Credit Notes/Payments/Stock Receipts use shared components with asePath param to route back to staff vs admin
- Business Profile shared component used by both staff/admin settings routes
- DataTable is generic/shared
- SupplierManagement is shared component (imported by staff; likely also used/admin)
- Inventory UI structure similar to dashboard patterns

**Differences (role-gated):**
- Staff layout nav tailored to staff workflows (includes Shop Catalog, Catalog Import, Supplier Bills, Counter Sales, Business Profile etc. as shown)
- Some admin-specific capabilities may exist in admin pages/components not imported by staff (not visible in staff scope) - within staff scope, components imported are the staff-facing variants passing appropriate basePath
- Order control components (status/payment/cancel) exist and are used in order detail; visibility/permissions enforced by API/business logic

---

## 20. Complete Control/Action Inventory Summary

See detailed per-component breakdown in source. Key interactive elements:
- Layout: sidebar toggle, theme toggle, user menu (logout)
- Dashboard: nav links
- Medicines: filters (search/manufacturer/form/composition), table pagination, row click ? drawer
- Inventory: add batch, search, table pagination/row click ? sheet with movement actions/history
- Suppliers: add/edit/delete with confirmations, search, pagination
- Orders list: row click to detail; detail: status change flow (confirm), payment actions, cancel, view billing/invoice/credit notes, item list
- Invoices/Credit Notes/Payments: filters, table pagination, row actions (view order, download PDF)
- Shop Catalog/Catalog Import: management/import workflows (extensive UI)
- Business Profile: form edits, save (patch)

All based on source code inspection only (no runtime/browser testing).

---

*Report generated from static analysis of frontend/src.*
