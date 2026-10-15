import { Module } from "@nestjs/common";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";
import { EmailProvider } from "./providers/email.provider";
import { WhatsAppProvider } from "./providers/whatsapp.provider";
import { SmsProvider } from "./providers/sms.provider";

/**
 * Notifications module — delivery-attempt ledger over Email / WhatsApp / SMS.
 *
 * PrismaModule and ConfigModule are global, so PrismaService / ConfigService
 * are available without imports. Each channel is a separate provider reading
 * its own env keys; a channel with no URL is honestly NOT_CONFIGURED and is
 * never faked as sent.
 *
 * The exported NotificationsService is consumed (opt-in, non-blocking) by the
 * order/payment/invoice services; those modules import this one.
 */
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, EmailProvider, WhatsAppProvider, SmsProvider],
  exports: [NotificationsService],
})
export class NotificationsModule {}