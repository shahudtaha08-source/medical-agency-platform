import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NotificationChannel } from "@prisma/client";
import { ChannelProviderConfig, HttpChannelProvider } from "./channel-provider";

/**
 * Email channel. Sends the shared JSON envelope to NOTIFICATIONS_EMAIL_URL
 * (with an optional NOTIFICATIONS_EMAIL_API_KEY bearer token and
 * NOTIFICATIONS_EMAIL_FROM sender). With no URL configured the channel is
 * NOT_CONFIGURED and no email is ever sent or faked.
 */
@Injectable()
export class EmailProvider extends HttpChannelProvider {
  readonly channel = NotificationChannel.EMAIL;

  protected readonly config: ChannelProviderConfig = {
    urlKey: "notifications.email.url",
    apiKeyKey: "notifications.email.apiKey",
    fromKey: "notifications.email.from",
    timeoutMsKey: "notifications.email.timeoutMs",
    defaultTimeoutMs: 15000,
  };

  constructor(configService: ConfigService) {
    super(configService);
  }
}
