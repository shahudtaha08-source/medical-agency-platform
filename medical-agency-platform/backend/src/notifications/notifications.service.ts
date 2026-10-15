import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  NotificationChannel,
  NotificationEventType,
  NotificationReferenceType,
  NotificationStatus,
  Prisma,
} from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { EmailProvider } from "./providers/email.provider";
import { WhatsAppProvider } from "./providers/whatsapp.provider";
import { SmsProvider } from "./providers/sms.provider";
import { NotificationProvider } from "./providers/channel-provider";
import { orderEventMessage, billReadyMessage } from "./notification-templates";

/**
 * NotificationsService — the delivery-attempt ledger.
 *
 * CONTRACT:
 *   - EVERY attempt is recorded in `notification_records` with the honest
 *     outcome: SENT only after the provider accepted it, FAILED when the
 *     provider errored, NOT_CONFIGURED when the channel has no provider URL.
 *     Nothing is ever fabricated as delivered, and no attempt is dropped.
 *   - Dispatch NEVER fails the business operation that raised it. The
 *     fire-and-forget entry point (`notifyReferenceSafely`) swallows every
 *     error so order/payment/invoice flows are not blocked — but the error
 *     IS persisted on the record for humans.
 *   - Recipients come from stored document rows (frozen invoice buyer, order
 *     billing snapshot, offline-sale customer) — never invented.
 *   - No credentials ever leave this module; provider keys live in env only.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  private readonly providers: NotificationProvider[];

  constructor(
    private readonly prisma: PrismaService,
    emailProvider: EmailProvider,
    whatsappProvider: WhatsAppProvider,
    smsProvider: SmsProvider,
  ) {
    this.providers = [emailProvider, whatsappProvider, smsProvider];
  }

  /**
   * Fire-and-forget dispatch for a document reference — NEVER throws into the
   * business flow. Order/payment/invoice services call this; failures land on
   * the notification record, not in the caller's transaction.
   */
  notifyReferenceSafely(
    referenceType: NotificationReferenceType,
    referenceId: number,
    eventType: NotificationEventType,
    channel?: NotificationChannel,
  ): void {
    void this.dispatchForReference(referenceType, referenceId, eventType, channel).catch(
      (err: unknown) => {
        const detail = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Notification dispatch skipped (${referenceType}#${referenceId}): ${detail}`,
        );
      },
    );
  }

  /**
   * Resolve the document, build the message for the requested event, and
   * dispatch. Returns one result per channel attempted. The manual re-send
   * endpoint uses this; it runs synchronously so the caller sees the real
   * per-channel outcome as the record rows are written.
   */
  async dispatchForReference(
    referenceType: NotificationReferenceType,
    referenceId: number,
    eventType: NotificationEventType,
    channel?: NotificationChannel,
  ): Promise<NotificationAttemptResult[]> {
    const context = await this.resolveReference(referenceType, referenceId);
    if (!context) {
      throw new NotFoundException(
        `No ${referenceType} document found for reference id ${referenceId}`,
      );
    }

    if (channel && !this.recipientFor(channel, context)) {
      throw new BadRequestException(
        `The ${referenceType} document has no ${this.recipientLabel(channel)} to send to`,
      );
    }

    // A bill document is only ever "bill ready"; an order carries the caller's
    // lifecycle event verbatim.
    const event =
      context.kind === "order" ? eventType : NotificationEventType.BILL_READY;
    const message =
      context.kind === "order"
        ? orderEventMessage(event, {
            orderId: context.orderId,
            customerName: context.customerName,
            amount: context.amount,
          })
        : billReadyMessage({
            documentNumber: context.documentNumber,
            amount: context.amount,
          });

    return this.dispatch({
      eventType: event,
      referenceType,
      referenceId,
      target: {
        email: context.email,
        phone: context.phone,
        subject: message.subject,
        body: message.body,
      },
      channel,
    });
  }

  private async dispatch(options: {
    eventType: NotificationEventType;
    referenceType: NotificationReferenceType;
    referenceId: number;
    target: { email: string | null; phone: string | null; subject: string; body: string };
    channel?: NotificationChannel;
  }): Promise<NotificationAttemptResult[]> {
    const { target, referenceType, referenceId, eventType } = options;
    const channels: NotificationChannel[] = options.channel
      ? [options.channel]
      : [NotificationChannel.EMAIL, NotificationChannel.WHATSAPP, NotificationChannel.SMS];

    const results: NotificationAttemptResult[] = [];
    for (const channel of channels) {
      const recipient = this.recipientFor(channel, target);
      if (!recipient) continue; // no address on this channel — nothing honest to attempt
      results.push(
        await this.attempt(channel, recipient, {
          eventType,
          referenceType,
          referenceId,
          subject: target.subject,
          body: target.body,
        }),
      );
    }
    return results;
  }

  private async attempt(
    channel: NotificationChannel,
    recipient: string,
    base: {
      eventType: NotificationEventType;
      referenceType: NotificationReferenceType;
      referenceId: number;
      subject: string;
      body: string;
    },
  ): Promise<NotificationAttemptResult> {
    const provider = this.providers.find((p) => p.channel === channel);
    if (!provider) {
      throw new Error(`No notification provider registered for channel ${channel}`);
    }

    const recordData: Prisma.NotificationRecordCreateInput = {
      eventType: base.eventType,
      channel,
      status: NotificationStatus.PENDING,
      referenceType: base.referenceType,
      referenceId: base.referenceId,
      recipient,
      subject: base.subject,
      message: base.body,
    };

    if (!provider.isConfigured()) {
      const record = await this.prisma.notificationRecord.create({
        data: {
          ...recordData,
          status: NotificationStatus.NOT_CONFIGURED,
          providerError: `Missing configuration: ${provider.missingConfig().join(", ")}`,
        },
      });
      return {
        channel,
        status: NotificationStatus.NOT_CONFIGURED,
        recordId: record.id,
        recipient,
      };
    }

    const pending = await this.prisma.notificationRecord.create({ data: recordData });
    try {
      await provider.send({ recipient, subject: base.subject, body: base.body });
      const sent = await this.prisma.notificationRecord.update({
        where: { id: pending.id },
        data: { status: NotificationStatus.SENT, sentAt: new Date(), providerError: null },
      });
      return { channel, status: NotificationStatus.SENT, recordId: sent.id, recipient };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown provider error";
      const failed = await this.prisma.notificationRecord.update({
        where: { id: pending.id },
        data: { status: NotificationStatus.FAILED, providerError: message },
      });
      return { channel, status: NotificationStatus.FAILED, recordId: failed.id, recipient };
    }
  }

  private recipientLabel(channel: NotificationChannel): string {
    return channel === NotificationChannel.EMAIL ? "email address" : "phone number";
  }

  private recipientFor(
    channel: NotificationChannel,
    target: { email: string | null; phone: string | null },
  ): string | null {
    if (channel === NotificationChannel.EMAIL) return target.email?.trim() || null;
    return target.phone?.trim() || null;
  }

  /**
   * Load the frozen recipient facts for a document reference.
   */
  private async resolveReference(
    referenceType: NotificationReferenceType,
    referenceId: number,
  ): Promise<
    | {
        kind: "order";
        email: string | null;
        phone: string | null;
        orderId: number;
        customerName: string | null;
        amount: string | null;
      }
    | {
        kind: "bill";
        email: string | null;
        phone: string | null;
        documentNumber: string;
        amount: string | null;
      }
    | null
  > {
    if (referenceType === NotificationReferenceType.INVOICE) {
      const invoice = await this.prisma.invoice.findUnique({
        where: { id: referenceId },
        select: {
          invoiceNumber: true,
          totalAmount: true,
          buyerEmail: true,
          buyerPhone: true,
        },
      });
      if (!invoice) return null;
      return {
        kind: "bill",
        email: invoice.buyerEmail,
        phone: invoice.buyerPhone,
        documentNumber: invoice.invoiceNumber,
        amount: invoice.totalAmount.toFixed(2),
      };
    }

    if (referenceType === NotificationReferenceType.OFFLINE_SALE) {
      const sale = await this.prisma.offlineSale.findUnique({
        where: { id: referenceId },
        select: {
          referenceNumber: true,
          grandTotal: true,
          customerEmail: true,
          customerPhone: true,
        },
      });
      if (!sale) return null;
      return {
        kind: "bill",
        email: sale.customerEmail,
        phone: sale.customerPhone,
        documentNumber: sale.referenceNumber,
        amount: sale.grandTotal.toFixed(2),
      };
    }

    // ORDER: prefer the frozen billing snapshot, fall back to the account row.
    const order = await this.prisma.order.findUnique({
      where: { id: referenceId },
      select: {
        id: true,
        subtotal: true,
        user: { select: { email: true, phone: true, fullName: true } },
        billingSnapshot: {
          select: { buyerEmail: true, buyerPhone: true, buyerFullName: true },
        },
      },
    });
    if (!order) return null;
    const snapshot = order.billingSnapshot;
    return {
      kind: "order",
      email: snapshot?.buyerEmail ?? order.user.email,
      phone: snapshot?.buyerPhone ?? order.user.phone,
      orderId: order.id,
      customerName: snapshot?.buyerFullName ?? order.user.fullName,
      amount: order.subtotal.toFixed(2),
    };
  }
}

export interface NotificationAttemptResult {
  channel: NotificationChannel;
  status: NotificationStatus;
  recordId: number;
  recipient: string;
}