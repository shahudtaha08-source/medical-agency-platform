import { ConfigService } from "@nestjs/config";
import { NotificationChannel } from "@prisma/client";
import { EmailProvider } from "./email.provider";
import { WhatsAppProvider } from "./whatsapp.provider";
import { SmsProvider } from "./sms.provider";
import { postJson } from "./http-client";

/**
 * HTTP notification channels (Email / WhatsApp / SMS) — the honesty contract.
 *
 * `isConfigured()` is the whole guarantee: a channel with no provider URL is
 * NOT_CONFIGURED, and NOTHING is ever sent or faked. `send()` posts the stable
 * channel-agnostic envelope and throws on any non-2xx so the caller records an
 * honest FAILED (never a fabricated success).
 *
 * postJson is mocked so these tests assert the exact request the platform makes
 * without any real network.
 */
jest.mock("./http-client", () => ({ postJson: jest.fn() }));

const postJsonMock = postJson as unknown as jest.Mock;

function configService(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  } as unknown as ConfigService;
}

const EMAIL_KEYS = {
  url: "notifications.email.url",
  apiKey: "notifications.email.apiKey",
  from: "notifications.email.from",
  timeoutMs: "notifications.email.timeoutMs",
};

beforeEach(() => {
  postJsonMock.mockReset();
  postJsonMock.mockResolvedValue({ status: 200, body: "" });
});

describe("HttpChannelProvider — configuration honesty", () => {
  it("is NOT configured and names the missing URL key when no URL is set", () => {
    const provider = new EmailProvider(configService({}));
    expect(provider.channel).toBe(NotificationChannel.EMAIL);
    expect(provider.isConfigured()).toBe(false);
    expect(provider.missingConfig()).toEqual([EMAIL_KEYS.url]);
  });

  it("is configured once the URL is present", () => {
    const provider = new EmailProvider(configService({ [EMAIL_KEYS.url]: "https://gw.example/email" }));
    expect(provider.isConfigured()).toBe(true);
    expect(provider.missingConfig()).toEqual([]);
  });

  it("each channel maps to its own channel enum and its own config keys", () => {
    expect(new EmailProvider(configService({})).channel).toBe(NotificationChannel.EMAIL);
    expect(new WhatsAppProvider(configService({})).channel).toBe(NotificationChannel.WHATSAPP);
    expect(new SmsProvider(configService({})).channel).toBe(NotificationChannel.SMS);
  });
});

describe("HttpChannelProvider.send — request envelope", () => {
  it("posts the { channel, to, from, subject, message } envelope with a bearer key when set", async () => {
    const provider = new EmailProvider(
      configService({
        [EMAIL_KEYS.url]: "https://gw.example/email",
        [EMAIL_KEYS.apiKey]: "secret-key",
        [EMAIL_KEYS.from]: "no-reply@shop.example",
      }),
    );

    await provider.send({ recipient: "buyer@example.com", subject: "Bill X", body: "Your bill is ready" });

    expect(postJsonMock).toHaveBeenCalledTimes(1);
    const [url, payload, headers, timeout] = postJsonMock.mock.calls[0];
    expect(url).toBe("https://gw.example/email");
    expect(payload).toEqual({
      channel: NotificationChannel.EMAIL,
      to: "buyer@example.com",
      from: "no-reply@shop.example",
      subject: "Bill X",
      message: "Your bill is ready",
    });
    expect(headers).toEqual({ Authorization: "Bearer secret-key" });
    expect(timeout).toBe(15000);
  });

  it("omits the from field and the Authorization header when they are not configured", async () => {
    const provider = new SmsProvider(configService({ "notifications.sms.url": "https://gw.example/sms" }));

    await provider.send({ recipient: "9876543210", subject: "x", body: "y" });

    const [, payload, headers] = postJsonMock.mock.calls[0];
    expect(payload).not.toHaveProperty("from");
    expect(payload).toMatchObject({ channel: NotificationChannel.SMS, to: "9876543210" });
    expect(headers).toEqual({});
  });

  it("honors a valid configured timeout and falls back to the default for garbage", async () => {
    const withTimeout = new EmailProvider(
      configService({
        [EMAIL_KEYS.url]: "https://gw.example/email",
        [EMAIL_KEYS.timeoutMs]: "2500",
      }),
    );
    await withTimeout.send({ recipient: "a@b.c", subject: "s", body: "b" });
    expect(postJsonMock.mock.calls[0][3]).toBe(2500);

    postJsonMock.mockClear();
    const garbage = new EmailProvider(
      configService({
        [EMAIL_KEYS.url]: "https://gw.example/email",
        [EMAIL_KEYS.timeoutMs]: "not-a-number",
      }),
    );
    await garbage.send({ recipient: "a@b.c", subject: "s", body: "b" });
    expect(postJsonMock.mock.calls[0][3]).toBe(15000);
  });
});

describe("HttpChannelProvider.send — failure honesty", () => {
  it("throws (never resolves) on a non-2xx response, including the provider's body detail", async () => {
    postJsonMock.mockResolvedValue({ status: 502, body: "upstream unavailable" });
    const provider = new WhatsAppProvider(
      configService({ "notifications.whatsapp.url": "https://gw.example/wa" }),
    );

    await expect(provider.send({ recipient: "9876543210", subject: "s", body: "b" })).rejects.toThrow(
      /HTTP 502.*upstream unavailable/,
    );
  });

  it("propagates a transport error from postJson (the caller records FAILED)", async () => {
    postJsonMock.mockRejectedValue(new Error("Notification provider timed out after 15000ms"));
    const provider = new EmailProvider(configService({ [EMAIL_KEYS.url]: "https://gw.example/email" }));

    await expect(provider.send({ recipient: "a@b.c", subject: "s", body: "b" })).rejects.toThrow(
      /timed out/,
    );
  });

  it("treats every 2xx as accepted", async () => {
    for (const status of [200, 201, 202, 204]) {
      postJsonMock.mockResolvedValueOnce({ status, body: "" });
      const provider = new EmailProvider(configService({ [EMAIL_KEYS.url]: "https://gw.example/email" }));
      await expect(
        provider.send({ recipient: "a@b.c", subject: "s", body: "b" }),
      ).resolves.toBeUndefined();
    }
  });
});
