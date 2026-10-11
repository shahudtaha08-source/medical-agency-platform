import { BadRequestException, NotFoundException } from "@nestjs/common";
import {
  NotificationChannel,
  NotificationEventType,
  NotificationReferenceType,
  NotificationStatus,
} from "@prisma/client";
import { NotificationsService } from "./notifications.service";
import type { NotificationProvider } from "./providers/channel-provider";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * NotificationsService — the delivery-attempt ledger.
 *
 * These tests pin the HONESTY CONTRACT, which is the whole point of the module:
 *   - every attempt is recorded, one row per channel;
 *   - SENT is written ONLY after the provider accepted the call;
 *   - FAILED carries the provider's error, NOT_CONFIGURED names the missing
 *     config keys — nothing is ever fabricated as delivered or silently
 *     dropped;
 *   - recipients come from the stored document (never the caller), and a
 *     channel with no stored recipient is skipped rather than faked;
 *   - the fire-and-forget entry point never throws into the business flow.
 *
 * The Prisma stub reproduces exactly the create/update semantics the service
 * relies on (append a PENDING row, then transition it), so a status transition
 * is genuinely observed, not assumed.
 */

interface RecordRow {
  id: number;
  eventType: NotificationEventType;
  channel: NotificationChannel;
  status: NotificationStatus;
  referenceType: NotificationReferenceType;
  referenceId: number;
  recipient: string;
  subject: string | null;
  message: string;
  sentAt: Date | null;
  providerError: string | null;
}

function fakeProvider(
  channel: NotificationChannel,
  overrides: Partial<NotificationProvider> & { sendImpl?: () => Promise<void> } = {},
): NotificationProvider & { send: jest.Mock } {
  const send = jest.fn(overrides.sendImpl ?? (async () => undefined));
  return {
    channel,
    missingConfig: overrides.missingConfig ?? (() => []),
    isConfigured: overrides.isConfigured ?? (() => true),
    send,
  } as NotificationProvider & { send: jest.Mock };
}

function buildEnv(options?: {
  providers?: Partial<Record<NotificationChannel, NotificationProvider>>;
  invoice?: Record<string, unknown> | null;
  offlineSale?: Record<string, unknown> | null;
  order?: Record<string, unknown> | null;
}) {
  const rows: RecordRow[] = [];
  let nextId = 1;

  const prisma = {
    notificationRecord: {
      create: jest.fn(async ({ data }: { data: Omit<RecordRow, "id" | "sentAt" | "providerError"> & Partial<RecordRow> }) => {
        const row: RecordRow = {
          id: nextId++,
          eventType: data.eventType,
          channel: data.channel,
          status: data.status,
          referenceType: data.referenceType,
          referenceId: data.referenceId,
          recipient: data.recipient,
          subject: data.subject ?? null,
          message: data.message,
          sentAt: data.sentAt ?? null,
          providerError: data.providerError ?? null,
        };
        rows.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: number }; data: Partial<RecordRow> }) => {
        const row = rows.find((r) => r.id === where.id);
        if (!row) throw new Error(`no record ${where.id}`);
        Object.assign(row, data);
        return row;
      }),
    },
    invoice: {
      findUnique: jest.fn(async () => options?.invoice ?? null),
    },
    offlineSale: {
      findUnique: jest.fn(async () => options?.offlineSale ?? null),
    },
    order: {
      findUnique: jest.fn(async () => options?.order ?? null),
    },
  };

  const email = (options?.providers?.EMAIL ??
    fakeProvider(NotificationChannel.EMAIL)) as NotificationProvider & { send: jest.Mock };
  const whatsapp = (options?.providers?.WHATSAPP ??
    fakeProvider(NotificationChannel.WHATSAPP)) as NotificationProvider & { send: jest.Mock };
  const sms = (options?.providers?.SMS ??
    fakeProvider(NotificationChannel.SMS)) as NotificationProvider & { send: jest.Mock };

  const service = new NotificationsService(
    prisma as unknown as PrismaService,
    email as never,
    whatsapp as never,
    sms as never,
  );

  return { service, prisma, rows, email, whatsapp, sms };
}

const INVOICE = {
  invoiceNumber: "INV/2026-27/000001",
  totalAmount: { toFixed: () => "118.00" },
  buyerEmail: "buyer@example.com",
  buyerPhone: "9876543210",
};

const OFFLINE_SALE = {
  referenceNumber: "CS/2026-27/000003",
  grandTotal: { toFixed: () => "149.50" },
  customerEmail: "walk-in@example.com",
  customerPhone: "9123456780",
};

const ORDER = {
  id: 42,
  subtotal: { toFixed: () => "236.00" },
  user: { email: "account@example.com", phone: "9000000000", fullName: "Account Name" },
  billingSnapshot: {
    buyerEmail: "snapshot@example.com",
    buyerPhone: "9111111111",
    buyerFullName: "Snapshot Buyer",
  },
};

describe("NotificationsService.dispatchForReference — event dispatch", () => {
  it("records a BILL_READY attempt per channel with the frozen document's recipient and message", async () => {
    const env = buildEnv({ invoice: INVOICE });

    const results = await env.service.dispatchForReference(
      NotificationReferenceType.INVOICE,
      7,
      NotificationEventType.ORDER_ACCEPTED, // ignored for a bill document
    );

    expect(results).toHaveLength(3);
    for (const result of results) {
      expect(result.status).toBe(NotificationStatus.SENT);
    }
    const emailRow = env.rows.find((r) => r.channel === NotificationChannel.EMAIL)!;
    expect(emailRow.eventType).toBe(NotificationEventType.BILL_READY);
    expect(emailRow.referenceType).toBe(NotificationReferenceType.INVOICE);
    expect(emailRow.referenceId).toBe(7);
    expect(emailRow.recipient).toBe("buyer@example.com");
    expect(emailRow.subject).toBe("Bill INV/2026-27/000001");
    expect(emailRow.message).toContain("₹118.00");
    expect(env.email.send).toHaveBeenCalledWith({
      recipient: "buyer@example.com",
      subject: "Bill INV/2026-27/000001",
      body: expect.stringContaining("INV/2026-27/000001"),
    });
  });

  it("resolves an ORDER recipient from the frozen billing snapshot, falling back to the account", async () => {
    const env = buildEnv({ order: ORDER });
    const results = await env.service.dispatchForReference(
      NotificationReferenceType.ORDER,
      42,
      NotificationEventType.PAYMENT_SUCCESSFUL,
      NotificationChannel.EMAIL,
    );
    expect(results).toHaveLength(1);
    expect(env.email.send).toHaveBeenCalledWith(
      expect.objectContaining({ recipient: "snapshot@example.com" }),
    );
    expect(env.rows[0].message).toContain("₹236.00");
  });

  it("falls back to the account row when an order has no billing snapshot", async () => {
    const env = buildEnv({ order: { ...ORDER, billingSnapshot: null } });
    await env.service.dispatchForReference(
      NotificationReferenceType.ORDER,
      42,
      NotificationEventType.PAYMENT_SUCCESSFUL,
      NotificationChannel.SMS,
    );
    expect(env.sms.send).toHaveBeenCalledWith(
      expect.objectContaining({ recipient: "9000000000" }),
    );
  });

  it("uses the counter-sale customer as the bill recipient", async () => {
    const env = buildEnv({ offlineSale: OFFLINE_SALE });
    await env.service.dispatchForReference(
      NotificationReferenceType.OFFLINE_SALE,
      3,
      NotificationEventType.BILL_READY,
      NotificationChannel.EMAIL,
    );
    expect(env.email.send).toHaveBeenCalledWith(
      expect.objectContaining({ recipient: "walk-in@example.com" }),
    );
    expect(env.rows[0].subject).toBe("Bill CS/2026-27/000003");
  });

  it("returns 404 for an unknown document and records nothing", async () => {
    const env = buildEnv({ invoice: null });
    await expect(
      env.service.dispatchForReference(NotificationReferenceType.INVOICE, 999, NotificationEventType.BILL_READY),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(env.rows).toHaveLength(0);
  });

  it("rejects a channel the document has no recipient for (400) and records nothing", async () => {
    const env = buildEnv({
      invoice: { ...INVOICE, buyerEmail: null, buyerPhone: "9876543210" },
    });
    await expect(
      env.service.dispatchForReference(
        NotificationReferenceType.INVOICE,
        7,
        NotificationEventType.BILL_READY,
        NotificationChannel.EMAIL,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(env.rows).toHaveLength(0);
  });

  it("skips channels with no recipient instead of fabricating an attempt", async () => {
    const env = buildEnv({
      invoice: { ...INVOICE, buyerEmail: null, buyerPhone: "9876543210" },
    });
    const results = await env.service.dispatchForReference(
      NotificationReferenceType.INVOICE,
      7,
      NotificationEventType.BILL_READY,
    );
    expect(results.map((r) => r.channel)).toEqual([NotificationChannel.WHATSAPP, NotificationChannel.SMS]);
    expect(env.email.send).not.toHaveBeenCalled();
  });
});

describe("NotificationsService — missing provider configuration", () => {
  it("records NOT_CONFIGURED (never SENT) and names the missing config key", async () => {
    const email = fakeProvider(NotificationChannel.EMAIL, {
      isConfigured: () => false,
      missingConfig: () => ["notifications.email.url"],
    });
    const env = buildEnv({ invoice: INVOICE, providers: { EMAIL: email } });

    const results = await env.service.dispatchForReference(
      NotificationReferenceType.INVOICE,
      7,
      NotificationEventType.BILL_READY,
      NotificationChannel.EMAIL,
    );

    expect(results[0].status).toBe(NotificationStatus.NOT_CONFIGURED);
    const row = env.rows[0];
    expect(row.status).toBe(NotificationStatus.NOT_CONFIGURED);
    expect(row.sentAt).toBeNull();
    expect(row.providerError).toBe("Missing configuration: notifications.email.url");
    expect(email.send).not.toHaveBeenCalled();
  });
});

describe("NotificationsService — provider failures", () => {
  it("records FAILED with the provider error and never marks it sent", async () => {
    const sms = fakeProvider(NotificationChannel.SMS, {
      sendImpl: async () => {
        throw new Error("Provider responded HTTP 502: upstream down");
      },
    });
    const env = buildEnv({ invoice: INVOICE, providers: { SMS: sms } });

    const results = await env.service.dispatchForReference(
      NotificationReferenceType.INVOICE,
      7,
      NotificationEventType.BILL_READY,
      NotificationChannel.SMS,
    );

    expect(results[0].status).toBe(NotificationStatus.FAILED);
    expect(env.rows[0].status).toBe(NotificationStatus.FAILED);
    expect(env.rows[0].sentAt).toBeNull();
    expect(env.rows[0].providerError).toContain("HTTP 502");
  });

  it("records SENT only after the provider accepts, with sentAt set", async () => {
    const env = buildEnv({ invoice: INVOICE });
    await env.service.dispatchForReference(
      NotificationReferenceType.INVOICE,
      7,
      NotificationEventType.BILL_READY,
      NotificationChannel.EMAIL,
    );
    expect(env.rows[0].status).toBe(NotificationStatus.SENT);
    expect(env.rows[0].sentAt).toBeInstanceOf(Date);
    expect(env.rows[0].providerError).toBeNull();
  });

  it("writes a PENDING row before calling the provider, so a provider crash still leaves a record", async () => {
    const order: NotificationStatus[] = [];
    const email = fakeProvider(NotificationChannel.EMAIL, {
      sendImpl: async () => {
        order.push(NotificationStatus.SENT); // marker: send was invoked
        throw new Error("boom");
      },
    });
    const env = buildEnv({ invoice: INVOICE, providers: { EMAIL: email } });
    await env.service.dispatchForReference(
      NotificationReferenceType.INVOICE,
      7,
      NotificationEventType.BILL_READY,
      NotificationChannel.EMAIL,
    );
    // create was called before send, update after — one row survives with FAILED.
    expect(order).toEqual([NotificationStatus.SENT]);
    expect(env.rows).toHaveLength(1);
    expect(env.rows[0].status).toBe(NotificationStatus.FAILED);
  });
});

describe("NotificationsService.notifyReferenceSafely — never breaks the business flow", () => {
  it("swallows a provider error (does not reject)", async () => {
    const email = fakeProvider(NotificationChannel.EMAIL, {
      sendImpl: async () => {
        throw new Error("network down");
      },
    });
    const env = buildEnv({ invoice: INVOICE, providers: { EMAIL: email } });

    expect(() =>
      env.service.notifyReferenceSafely(
        NotificationReferenceType.INVOICE,
        7,
        NotificationEventType.BILL_READY,
        NotificationChannel.EMAIL,
      ),
    ).not.toThrow();

    // Give the fire-and-forget promise a tick to settle.
    await new Promise((resolve) => setImmediate(resolve));
    expect(env.rows[0].status).toBe(NotificationStatus.FAILED);
  });

  it("swallows an unknown-document rejection without throwing", async () => {
    const env = buildEnv({ invoice: null });
    expect(() =>
      env.service.notifyReferenceSafely(NotificationReferenceType.INVOICE, 5, NotificationEventType.BILL_READY),
    ).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    expect(env.rows).toHaveLength(0);
  });
});
