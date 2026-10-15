import { useMutation } from "@tanstack/react-query";
import { sendNotification } from "@/services/notification.service";
import type { NotificationAttemptResult, SendNotificationInput } from "@/types/notification";

/**
 * Manual (re)send of a bill/order notice (Phase 1.5). One-shot mutation — the
 * register supplies the document reference and channel; the resolved
 * per-channel outcomes are handed to the caller, which renders the HONEST
 * result (including NOT_CONFIGURED) and never claims delivery that did not
 * happen. The document itself is never mutated by a send.
 */
export function useSendNotification() {
  return useMutation<NotificationAttemptResult[], unknown, SendNotificationInput>({
    mutationFn: (input) => sendNotification(input),
  });
}
