import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NotificationChannel } from "@prisma/client";
import { ChannelProviderConfig, HttpChannelProvider } from "./channel-provider";

/**
 * SMS channel. Sends the shared JSON envelope to NOTIFICATIONS_SMS_URL
 * (optional bearer key + sender/sender-id). With no URL configured the channel
 * is NOT_CONFIGURED — no message is ever sent or faked.
 */
@Injectable()
export class SmsProvider extends HttpChannelProvider {
  readonly channel = NotificationChannel.SMS;

  protected readonly config: ChannelProviderConfig = {
    urlKey: "notifications.sms.url",
    apiKeyKey: "notifications.sms.apiKey",
    fromKey: "notifications.sms.from",
    timeoutMsKey: "notifications.sms.timeoutMs",
    defaultTimeoutMs: 15000,
  };

  constructor(configService: ConfigService) {
    super(configService);
  }
}
