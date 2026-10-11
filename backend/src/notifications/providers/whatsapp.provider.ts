import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NotificationChannel } from "@prisma/client";
import { ChannelProviderConfig, HttpChannelProvider } from "./channel-provider";

/**
 * WhatsApp channel. Sends the shared JSON envelope to
 * NOTIFICATIONS_WHATSAPP_URL (optional bearer key + sender). With no URL
 * configured the channel is NOT_CONFIGURED — no message is ever sent or faked.
 */
@Injectable()
export class WhatsAppProvider extends HttpChannelProvider {
  readonly channel = NotificationChannel.WHATSAPP;

  protected readonly config: ChannelProviderConfig = {
    urlKey: "notifications.whatsapp.url",
    apiKeyKey: "notifications.whatsapp.apiKey",
    fromKey: "notifications.whatsapp.from",
    timeoutMsKey: "notifications.whatsapp.timeoutMs",
    defaultTimeoutMs: 15000,
  };

  constructor(configService: ConfigService) {
    super(configService);
  }
}
