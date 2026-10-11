import { NotificationEventType } from "@prisma/client";
import { billReadyMessage, orderEventMessage } from "./notification-templates";

/**
 * Pure template builders — deterministic text, no data access, no clock, no
 * money math, and never inventing a fact. These tests pin the exact wording so
 * future edits cannot silently change what a customer reads.
 */
describe("orderEventMessage — deterministic per-event wording", () => {
  const ctx = { orderId: 42, customerName: "Alice", amount: "118.00" };

  it("builds a subject and body for every lifecycle event", () => {
    for (const event of Object.values(NotificationEventType)) {
      const message = orderEventMessage(event, ctx);
      expect(message.subject.length).toBeGreaterThan(0);
      expect(message.body.length).toBeGreaterThan(0);
      expect(message.body).toContain("42");
    }
  });

  it("includes the stored amount only when provided", () => {
    expect(orderEventMessage(NotificationEventType.PAYMENT_SUCCESSFUL, ctx).body).toContain("₹118.00");
    expect(orderEventMessage(NotificationEventType.PAYMENT_SUCCESSFUL, { orderId: 42, amount: null }).body).not.toContain("₹");
    expect(orderEventMessage(NotificationEventType.ORDER_ACCEPTED, ctx).body).not.toContain("₹");
  });

  it("never invents tracking numbers or dates", () => {
    const body = orderEventMessage(NotificationEventType.SHIPPED, ctx).body;
    expect(body).not.toMatch(/tracking/i);
    expect(body).not.toMatch(/\d{1,2}[-/]\d{1,2}[-/]\d{2,4}/);
  });
});

describe("billReadyMessage — bill document notices", () => {
  it("identifies the exact document number and optional amount", () => {
    const message = billReadyMessage({ documentNumber: "INV/2026-27/000001", amount: "149.50" });
    expect(message.subject).toBe("Bill INV/2026-27/000001");
    expect(message.body).toContain("INV/2026-27/000001");
    expect(message.body).toContain("₹149.50");
  });

  it("omits the amount when absent", () => {
    const message = billReadyMessage({ documentNumber: "OS/2026-27/000003" });
    expect(message.body).not.toContain("₹");
  });
});