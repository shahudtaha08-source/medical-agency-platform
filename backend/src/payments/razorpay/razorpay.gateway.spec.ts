import { ServiceUnavailableException } from "@nestjs/common";
import { RazorpayGateway } from "./razorpay.gateway";

/**
 * RazorpayGateway unit tests (Phase 4.2 + 4.2A).
 *
 * The SDK itself is never instantiated with real credentials here; the private
 * `sdk()` seam is stubbed with a fake client so no network leaves the test.
 * These tests pin the strict adapter contract: order ids must look like
 * Razorpay order ids, an unconfigured server fails fast and loudly, and the
 * receipt idempotency key (Phase 4.2A) heals a crash-window retry by
 * recovering the previous order instead of creating a duplicate.
 */

const KEY_ID = "rzp_test_keyid";
const KEY_SECRET = "test_key_secret";

function configService(values: Record<string, string>) {
  return {
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback ?? ""),
  };
}

describe("RazorpayGateway.createOrder", () => {
  it("creates an order with the exact server-derived amount in paise and returns a strict shape", async () => {
    const fakeClient = {
      orders: {
        create: jest.fn().mockResolvedValue({ id: "order_9A33XWu170gUtm", amount: 18000, currency: "INR" }),
      },
    };
    const gateway = new RazorpayGateway(
      configService({ "razorpay.keyId": KEY_ID, "razorpay.keySecret": KEY_SECRET }) as any,
    );
    (gateway as any).sdk = () => fakeClient;

    const order = await gateway.createOrder({
      amountPaise: 18000,
      currency: "INR",
      receipt: "ORDER-1",
      notes: { orderId: "1" },
    });

    expect(fakeClient.orders.create).toHaveBeenCalledWith({
      amount: 18000,
      currency: "INR",
      receipt: "ORDER-1",
      notes: { orderId: "1" },
    });
    expect(order).toEqual({ id: "order_9A33XWu170gUtm", amount: 18000, currency: "INR" });
  });

  it("fails fast with 503 when the server is not configured with Razorpay credentials", async () => {
    const gateway = new RazorpayGateway(
      configService({ "razorpay.keyId": "", "razorpay.keySecret": "" }) as any,
    );

    await expect(
      gateway.createOrder({ amountPaise: 100, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("fails fast with 503 when only ONE credential is present", async () => {
    const gateway = new RazorpayGateway(
      configService({ "razorpay.keyId": KEY_ID, "razorpay.keySecret": "" }) as any,
    );

    await expect(
      gateway.createOrder({ amountPaise: 100, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("refuses to store a response that is not a valid Razorpay order id", async () => {
    const fakeClient = {
      orders: { create: jest.fn().mockResolvedValue({ id: "garbage", amount: 18000, currency: "INR" }) },
    };
    const gateway = new RazorpayGateway(
      configService({ "razorpay.keyId": KEY_ID, "razorpay.keySecret": KEY_SECRET }) as any,
    );
    (gateway as any).sdk = () => fakeClient;

    await expect(
      gateway.createOrder({ amountPaise: 18000, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("refuses to store an empty/unexpected order response", async () => {
    const fakeClient = {
      orders: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const gateway = new RazorpayGateway(
      configService({ "razorpay.keyId": KEY_ID, "razorpay.keySecret": KEY_SECRET }) as any,
    );
    (gateway as any).sdk = () => fakeClient;

    await expect(
      gateway.createOrder({ amountPaise: 18000, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe("RazorpayGateway.createOrder — duplicate-receipt recovery (Phase 4.2A)", () => {
  const credentials = { "razorpay.keyId": KEY_ID, "razorpay.keySecret": KEY_SECRET };
  // Razorpay's SDK rejects with this exact plain-object shape on HTTP 400;
  // the receipt idempotency key rejects a second create with the same receipt.
  const duplicateReceiptError = {
    statusCode: 400,
    error: {
      code: "BAD_REQUEST_ERROR",
      description: "An order with the same `receipt` value has already been created on this account.",
      source: "business",
      step: "payment_initiation",
    },
  };

  it("recovers the pre-existing order for the same receipt instead of creating a duplicate", async () => {
    const fakeClient = {
      orders: {
        create: jest.fn().mockRejectedValue(duplicateReceiptError),
        all: jest.fn().mockResolvedValue({
          items: [
            { id: "order_crash_window_1", amount: 18000, currency: "INR", receipt: "ORDER-1", status: "created" },
          ],
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    const order = await gateway.createOrder({
      amountPaise: 18000,
      currency: "INR",
      receipt: "ORDER-1",
      notes: { orderId: "1" },
    });

    expect(fakeClient.orders.all).toHaveBeenCalledWith({ receipt: "ORDER-1" });
    expect(order).toEqual({ id: "order_crash_window_1", amount: 18000, currency: "INR" });
  });

  it("refuses to reuse a recovered order whose amount does not match the authoritative amount", async () => {
    const fakeClient = {
      orders: {
        create: jest.fn().mockRejectedValue(duplicateReceiptError),
        all: jest.fn().mockResolvedValue({
          items: [{ id: "order_wrong_amount", amount: 99999, currency: "INR", receipt: "ORDER-1" }],
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(
      gateway.createOrder({ amountPaise: 18000, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("refuses to reuse a recovered order whose currency differs", async () => {
    const fakeClient = {
      orders: {
        create: jest.fn().mockRejectedValue(duplicateReceiptError),
        all: jest.fn().mockResolvedValue({
          items: [{ id: "order_wrong_currency", amount: 18000, currency: "USD", receipt: "ORDER-1" }],
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(
      gateway.createOrder({ amountPaise: 18000, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("fails rather than inventing an id when the recovery lookup finds nothing", async () => {
    const fakeClient = {
      orders: {
        create: jest.fn().mockRejectedValue(duplicateReceiptError),
        all: jest.fn().mockResolvedValue({ items: [] }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(
      gateway.createOrder({ amountPaise: 18000, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fakeClient.orders.all).toHaveBeenCalledWith({ receipt: "ORDER-1" });
  });

  it("maps an unrelated SDK failure to 503 (never leaks the SDK error as a 500)", async () => {
    const fakeClient = {
      orders: {
        create: jest.fn().mockRejectedValue({
          statusCode: 502,
          error: { code: "SERVER_ERROR", description: "upstream failure" },
        }),
        all: jest.fn(),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(
      gateway.createOrder({ amountPaise: 18000, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fakeClient.orders.all).not.toHaveBeenCalled();
  });

  it("does NOT trigger recovery for an unrelated 400 (e.g. amount rejection)", async () => {
    const fakeClient = {
      orders: {
        create: jest.fn().mockRejectedValue({
          statusCode: 400,
          error: { code: "BAD_REQUEST_ERROR", description: "Invalid amount" },
        }),
        all: jest.fn(),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(
      gateway.createOrder({ amountPaise: 18000, currency: "INR", receipt: "ORDER-1", notes: {} }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fakeClient.orders.all).not.toHaveBeenCalled();
  });
});

describe("RazorpayGateway.createRefund (Phase 4.3)", () => {
  const credentials = { "razorpay.keyId": KEY_ID, "razorpay.keySecret": KEY_SECRET };
  const refundParam = { paymentId: "pay_capture_1", amountPaise: 18000 };

  it("refunds the payment through payments.refund with the server-derived paise amount and returns a strict shape", async () => {
    const fakeClient = {
      payments: { refund: jest.fn().mockResolvedValue({ id: "rfnd_test_refund_1", amount: 18000, currency: "INR" }) },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    const refund = await gateway.createRefund(refundParam);

    expect(fakeClient.payments.refund).toHaveBeenCalledWith("pay_capture_1", { amount: 18000 });
    expect(refund).toEqual({ id: "rfnd_test_refund_1", amount: 18000, currency: "INR" });
  });

  it("refuses to confirm a response that is not a real Razorpay refund id", async () => {
    const fakeClient = {
      payments: { refund: jest.fn().mockResolvedValue({ id: "garbage", amount: 18000, currency: "INR" }) },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(gateway.createRefund(refundParam)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("refuses to confirm a response whose amount differs from the authoritative amount", async () => {
    const fakeClient = {
      payments: { refund: jest.fn().mockResolvedValue({ id: "rfnd_wrong", amount: 9999, currency: "INR" }) },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(gateway.createRefund(refundParam)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("refuses to confirm a response whose currency differs from INR", async () => {
    const fakeClient = {
      payments: { refund: jest.fn().mockResolvedValue({ id: "rfnd_wrong_ccy", amount: 18000, currency: "USD" }) },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(gateway.createRefund(refundParam)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("maps ANY SDK-level refund failure to 503 — never leaks the provider error body", async () => {
    const fakeClient = {
      payments: {
        refund: jest.fn().mockRejectedValue({
          statusCode: 400,
          error: { code: "BAD_REQUEST_ERROR", description: "Insufficient balance for refund. Contact support." },
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    let thrown: unknown;
    try {
      await gateway.createRefund(refundParam);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ServiceUnavailableException);
    expect((thrown as Error).message).toBe("Razorpay refund failed");
    expect(JSON.stringify(thrown)).not.toContain("Insufficient balance");
  });

  it("fails fast with 503 when the server is not configured with Razorpay credentials", async () => {
    const gateway = new RazorpayGateway(
      configService({ "razorpay.keyId": "", "razorpay.keySecret": "" }) as any,
    );

    await expect(gateway.createRefund(refundParam)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe("RazorpayGateway.lookupRefund — crash-window recovery read (Phase 5.8)", () => {
  const credentials = { "razorpay.keyId": KEY_ID, "razorpay.keySecret": KEY_SECRET };
  const lookupParam = { paymentId: "pay_capture_1", amountPaise: 18000 };

  it("returns found:false/none when the payment has no refunds on Razorpay", async () => {
    const fakeClient = {
      payments: {
        fetchMultipleRefund: jest.fn().mockResolvedValue({ entity: "collection", count: 0, items: [] }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    const result = await gateway.lookupRefund(lookupParam);

    expect(fakeClient.payments.fetchMultipleRefund).toHaveBeenCalledWith("pay_capture_1", { count: 100 });
    expect(result).toEqual({ found: false, reason: "none" });
  });

  it("adopts the exact full-amount INR refund when one exists (the crash-window recovery case)", async () => {
    const fakeClient = {
      payments: {
        fetchMultipleRefund: jest.fn().mockResolvedValue({
          entity: "collection",
          count: 1,
          items: [
            {
              id: "rfnd_crash_window_1",
              entity: "refund",
              amount: 18000,
              currency: "INR",
              payment_id: "pay_capture_1",
              created_at: 1700000000,
              status: "processed",
            },
          ],
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    const result = await gateway.lookupRefund(lookupParam);

    expect(result).toEqual({
      found: true,
      refund: { id: "rfnd_crash_window_1", amount: 18000, currency: "INR" },
    });
  });

  it("reports mismatch when refunds exist but none has the authoritative amount", async () => {
    const fakeClient = {
      payments: {
        fetchMultipleRefund: jest.fn().mockResolvedValue({
          entity: "collection",
          count: 1,
          items: [{ id: "rfnd_partial_1", entity: "refund", amount: 9999, currency: "INR" }],
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    const result = await gateway.lookupRefund(lookupParam);

    expect(result).toEqual({ found: false, reason: "mismatch" });
  });

  it("reports mismatch for a full amount but a foreign currency refund", async () => {
    const fakeClient = {
      payments: {
        fetchMultipleRefund: jest.fn().mockResolvedValue({
          entity: "collection",
          count: 1,
          items: [{ id: "rfnd_fx_1", entity: "refund", amount: 18000, currency: "USD" }],
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    const result = await gateway.lookupRefund(lookupParam);

    expect(result).toEqual({ found: false, reason: "mismatch" });
  });

  it("ignores list entries that are not real Razorpay refund ids (never adopted)", async () => {
    const fakeClient = {
      payments: {
        fetchMultipleRefund: jest.fn().mockResolvedValue({
          entity: "collection",
          count: 1,
          items: [{ id: "garbage", entity: "refund", amount: 18000, currency: "INR" }],
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    const result = await gateway.lookupRefund(lookupParam);

    expect(result).toEqual({ found: false, reason: "none" });
  });

  it("maps ANY SDK-level lookup failure to 503 and never leaks the provider body", async () => {
    const fakeClient = {
      payments: {
        fetchMultipleRefund: jest.fn().mockRejectedValue({
          statusCode: 401,
          error: { code: "BAD_REQUEST_ERROR", description: "boom details that must never leak" },
        }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    let thrown: unknown;
    try {
      await gateway.lookupRefund(lookupParam);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ServiceUnavailableException);
    expect((thrown as Error).message).toBe("Razorpay refund reconciliation lookup failed. Refund not confirmed.");
    expect(JSON.stringify(thrown)).not.toContain("boom details");
  });

  it("refuses a malformed lookup response (no items array) with 503", async () => {
    const fakeClient = {
      payments: {
        fetchMultipleRefund: jest.fn().mockResolvedValue({ entity: "collection" }),
      },
    };
    const gateway = new RazorpayGateway(configService(credentials) as any);
    (gateway as any).sdk = () => fakeClient;

    await expect(gateway.lookupRefund(lookupParam)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("fails fast with 503 when the server is not configured with Razorpay credentials", async () => {
    const gateway = new RazorpayGateway(
      configService({ "razorpay.keyId": "", "razorpay.keySecret": "" }) as any,
    );

    await expect(gateway.lookupRefund(lookupParam)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});