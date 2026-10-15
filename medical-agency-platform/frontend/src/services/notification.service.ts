import { apiClient } from "./api-client";
import type {
  NotificationAttemptResult,
  SendNotificationInput,
} from "@/types/notification";

/**
 * Notifications API (Phase 1.1). STAFF/ADMIN only.
 *
 * POST /api/notifications/send re-dispatches a bill/order notice to the STORED
 * document's frozen recipient. The response is the delivery-attempt ledger's
 * honest per-channel outcome (SENT / FAILED / NOT_CONFIGURED) — this client
 * surfaces that verbatim and NEVER turns a missing provider into a success.
 */
export async function sendNotification(
  input: SendNotificationInput,
): Promise<NotificationAttemptResult[]> {
  const { data } = await apiClient.post<NotificationAttemptResult[]>(
    "/notifications/send",
    input,
  );
  return data;
}

/** Human-safe message for a notification send error (never leaks details). */
export function notificationSendError(err: unknown): string {
  const status = (err as { response?: { status?: number; data?: { message?: string | string[] } } } | undefined)
    ?.response;
  const code = status?.status;
  if (code === 401) return "Your session has expired. Please sign in again.";
  if (code === 403) return "You do not have permission to send notifications.";
  if (code === 404) return "That document could not be found.";
  if (code === 400) {
    const message = status?.data?.message;
    if (Array.isArray(message) && message.length > 0) return message[0];
    if (typeof message === "string" && message.length > 0) return message;
    return "That document has no recipient for the chosen channel.";
  }
  return "Could not send the notification. Please try again.";
}
