import { RazorpayWebhookController } from "./razorpay-webhook.controller";

/**
 * RazorpayWebhookController unit tests (Phase 4.2).
 *
 * The controller is a thin, deliberately GUARD-FREE shim: authenticity comes
 * only from the X-Razorpay-Signature over the raw body, which is verified deep
 * in PaymentsService.handleWebhook. These tests pin that wiring — the raw
 * bytes and signature reached the service untouched.
 */

const service = {
  handleWebhook: jest.fn(async () => ({ received: true, handled: true })),
};

const controller = new RazorpayWebhookController(service as any);

const rawRequest = (rawBody?: Buffer) =>
  ({
    rawBody,
    headers: {},
  }) as any;

describe("RazorpayWebhookController", () => {
  beforeEach(() => {
    service.handleWebhook.mockClear();
  });

  it("has NO JWT auth guard — Razorpay authenticates via webhook signature only", () => {
    const guards = Reflect.getMetadata("__guards__", RazorpayWebhookController) as Function[];
    expect(guards ?? []).toHaveLength(0);
  });

  it("forwards the RAW body buffer and the signature header to the service untouched", async () => {
    const raw = Buffer.from('{"event":"payment.captured"}');
    const signature = "abc123";

    const result = await controller.handle(rawRequest(raw), signature);

    expect(service.handleWebhook).toHaveBeenCalledWith(raw, signature);
    expect(result).toEqual({ received: true, handled: true });
  });

  it("forwards an undefined signature (missing header) so the service rejects with 401", async () => {
    const raw = Buffer.from('{"event":"payment.captured"}');
    service.handleWebhook.mockResolvedValueOnce({ received: true, handled: false });

    await controller.handle(rawRequest(raw), undefined);

    expect(service.handleWebhook).toHaveBeenCalledWith(raw, undefined);
  });

  it("forwards an absent raw body so the service rejects with 400 (nothing invented)", async () => {
    await controller.handle(rawRequest(undefined), "sig");

    expect(service.handleWebhook).toHaveBeenCalledWith(undefined, "sig");
  });
});