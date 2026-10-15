import { NotificationChannel } from "@prisma/client";
import { ConfigService } from "@nestjs/config";
import { postJson } from "./http-client";

/** One attempt to notify a single recipient on a single channel. */
export interface NotificationDelivery {
  /** Email address (EMAIL) or phone number (WHATSAPP / SMS), as stored. */
  recipient: string;
  subject: string;
  body: string;
}

/**
 * A notification channel implementation.
 *
 * `isConfigured()` is the whole honesty contract: a channel that has no
 * provider URL is NOT_CONFIGURED, and the platform NEVER pretends otherwise.
 * `send()` performs the real external call and throws on any failure — the
 * caller records FAILED, it never fabricates a success.
 */
export interface NotificationProvider {
  readonly channel: NotificationChannel;
  /** Names of missing configuration keys, in operator-facing form. */
  missingConfig(): string[];
  isConfigured(): boolean;
  send(delivery: NotificationDelivery): Promise<void>;
}

/** Pointers to the env-backed configuration this channel reads. */
export interface ChannelProviderConfig {
  /** Config key holding the provider endpoint URL (required to be configured). */
  urlKey: string;
  /** Config key holding the bearer API key (optional). */
  apiKeyKey: string;
  /** Config key holding the sender identity (optional). */
  fromKey: string;
  /** Config key holding the timeout in ms (optional). */
  timeoutMsKey: string;
  defaultTimeoutMs: number;
}

/**
 * Shared implementation for the three HTTP-based channels.
 *
 * It posts a stable, channel-agnostic JSON envelope — `{ channel, to, from,
 * subject, message }` — to the configured endpoint with an optional
 * `Authorization: Bearer <key>`. The receiving gateway adapts that envelope to
 * its own vendor format (SES/SendGrid/Meta Cloud API/Twilio/...), which keeps
 * every vendor-specific detail out of this codebase and out of git.
 */
export abstract class HttpChannelProvider implements NotificationProvider {
  abstract readonly channel: NotificationChannel;
  protected abstract readonly config: ChannelProviderConfig;

  constructor(protected readonly configService: ConfigService) {}

  missingConfig(): string[] {
    const missing: string[] = [];
    if (!this.configService.get<string>(this.config.urlKey, "")) {
      missing.push(this.config.urlKey);
    }
    return missing;
  }

  isConfigured(): boolean {
    return this.missingConfig().length === 0;
  }

  /** The configured sender identity, or "" when the channel has no from. */
  protected get from(): string {
    return this.configService.get<string>(this.config.fromKey, "");
  }

  protected get timeoutMs(): number {
    const raw = this.configService.get<string>(this.config.timeoutMsKey, "");
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : this.config.defaultTimeoutMs;
  }

  protected buildPayload(delivery: NotificationDelivery): Record<string, unknown> {
    const from = this.from;
    return {
      channel: this.channel,
      to: delivery.recipient,
      ...(from ? { from } : {}),
      subject: delivery.subject,
      message: delivery.body,
    };
  }

  async send(delivery: NotificationDelivery): Promise<void> {
    const url = this.configService.get<string>(this.config.urlKey, "");
    const apiKey = this.configService.get<string>(this.config.apiKeyKey, "");
    const headers: Record<string, string> = apiKey
      ? { Authorization: `Bearer ${apiKey}` }
      : {};

    const response = await postJson(url, this.buildPayload(delivery), headers, this.timeoutMs);
    if (response.status < 200 || response.status >= 300) {
      const detail = response.body ? `: ${response.body.slice(0, 200)}` : "";
      throw new Error(`Provider responded HTTP ${response.status}${detail}`);
    }
  }
}
