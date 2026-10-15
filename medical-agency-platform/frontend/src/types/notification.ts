/**
 * Notifications (Phase 1.1 / 1.5 / 1.6) — the delivery-attempt ledger contract.
 *
 * A manual (re)send resolves the STORED document's frozen recipient and reports
 * the HONEST per-channel outcome. NOT_CONFIGURED is a first-class result: the
 * channel has no provider configured and NOTHING was sent — the UI must never
 * present that as a success.
 */

export type NotificationChannel = "EMAIL" | "WHATSAPP" | "SMS";

export type NotificationReferenceType = "ORDER" | "INVOICE" | "OFFLINE_SALE";

export type NotificationStatus = "PENDING" | "SENT" | "FAILED" | "NOT_CONFIGURED";

export interface SendNotificationInput {
  referenceType: NotificationReferenceType;
  referenceId: number;
  channel?: NotificationChannel;
}

export interface NotificationAttemptResult {
  channel: NotificationChannel;
  status: NotificationStatus;
  recordId: number;
  recipient: string;
}
