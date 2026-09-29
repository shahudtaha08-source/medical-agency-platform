/**
 * Stock receipt status workflow — the single source of truth for legal
 * transitions (Phase 6, Phase 12). Mirrors the proven
 * src/orders/order-status-workflow.ts design: a central matrix, pure and
 * DB-free, unit-tested, and consulted by the service before every write.
 *
 *   UPLOADED ──▶ PROCESSING ──▶ REVIEW_REQUIRED ──▶ PENDING_APPROVAL
 *      ▲              │              │                        │
 *      │              ▼              │              ┌─────────┴─────────┐
 *      └─────────── FAILED ◀────────┘              ▼                   ▼
 *       (retry)                                 APPROVED            REJECTED
 *                                              (inventory posted)  (terminal)
 *
 * THE SAFETY INVARIANT: APPROVED is the ONLY status that is ever accompanied
 * by an inventory write, and reaching it requires passing through
 * REVIEW_REQUIRED → PENDING_APPROVAL, i.e. a human reviewed the data and an
 * ADMIN/OWNER authorised it. There is deliberately NO edge from UPLOADED,
 * PROCESSING, FAILED or REVIEW_REQUIRED straight to APPROVED, so no code path
 * — and no direct database write in a future script — can skip review.
 */

import { ReceiptStatus } from "@prisma/client";

/** Every legal `from → to` edge. Anything not listed is rejected with 409. */
export const RECEIPT_STATUS_TRANSITIONS: Readonly<
  Record<ReceiptStatus, readonly ReceiptStatus[]>
> = Object.freeze({
  [ReceiptStatus.UPLOADED]: [
    ReceiptStatus.PROCESSING,
    // A receipt may be typed by hand with no document at all, in which case
    // there is nothing to extract and it goes straight to human review.
    ReceiptStatus.REVIEW_REQUIRED,
    ReceiptStatus.FAILED,
  ],
  [ReceiptStatus.PROCESSING]: [ReceiptStatus.REVIEW_REQUIRED, ReceiptStatus.FAILED],
  // Review is a loop: correcting data keeps the receipt in review.
  [ReceiptStatus.REVIEW_REQUIRED]: [
    ReceiptStatus.REVIEW_REQUIRED,
    ReceiptStatus.PENDING_APPROVAL,
    ReceiptStatus.FAILED,
  ],
  // A rejected or failed receipt may be re-opened for another attempt; an
  // approved receipt is final and can never be silently re-run.
  [ReceiptStatus.FAILED]: [ReceiptStatus.PROCESSING, ReceiptStatus.REVIEW_REQUIRED],
  [ReceiptStatus.PENDING_APPROVAL]: [ReceiptStatus.APPROVED, ReceiptStatus.REJECTED],
  [ReceiptStatus.APPROVED]: [],
  [ReceiptStatus.REJECTED]: [ReceiptStatus.REVIEW_REQUIRED],
});

export function isAllowedReceiptTransition(
  from: ReceiptStatus,
  to: ReceiptStatus,
): boolean {
  return RECEIPT_STATUS_TRANSITIONS[from].includes(to);
}

/** Statuses a staff member may still edit data in. */
export function isEditableStatus(status: ReceiptStatus): boolean {
  return (
    status === ReceiptStatus.UPLOADED ||
    status === ReceiptStatus.PROCESSING ||
    status === ReceiptStatus.REVIEW_REQUIRED ||
    status === ReceiptStatus.FAILED ||
    status === ReceiptStatus.REJECTED
  );
}

/**
 * Terminal-for-editing statuses. An APPROVED receipt is a posted financial and
 * inventory document: its items, quantities and totals are frozen, and the only
 * correction path is a separate stock movement (never a receipt rewrite).
 */
export function isLockedStatus(status: ReceiptStatus): boolean {
  return status === ReceiptStatus.APPROVED || status === ReceiptStatus.PENDING_APPROVAL;
}
