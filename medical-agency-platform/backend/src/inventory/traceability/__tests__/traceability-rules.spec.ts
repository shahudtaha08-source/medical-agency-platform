import {
  EXPIRY_WARNING_DAYS,
  daysUntilExpiry,
  reconcile,
  stockStatusFor,
} from "../traceability-rules";

/**
 * The quantity rules behind the traceability screen.
 *
 * These are the numbers an owner will act on, so they are pinned to the
 * examples the specification gives rather than tested loosely.
 */

const NOW = new Date("2026-09-29T10:00:00.000Z");
const DAY = 86_400_000;
const inDays = (n: number) => new Date(NOW.getTime() + n * DAY);

describe("stockStatusFor", () => {
  const healthy = { quantity: 100, minimumStockThreshold: 10 };

  it("reports IN_STOCK for a healthy batch well inside its expiry", () => {
    expect(stockStatusFor({ ...healthy, expiryDate: inDays(400) }, NOW)).toBe("IN_STOCK");
  });

  it("reports SOLD_OUT when nothing is left", () => {
    expect(stockStatusFor({ quantity: 0, minimumStockThreshold: 10, expiryDate: inDays(400) }, NOW)).toBe(
      "SOLD_OUT",
    );
  });

  it("reports LOW_STOCK using the batch's own minimumStockThreshold", () => {
    // At the threshold exactly => low. This reuses the per-batch setting rather
    // than inventing a global cutoff.
    expect(stockStatusFor({ quantity: 10, minimumStockThreshold: 10, expiryDate: inDays(400) }, NOW)).toBe(
      "LOW_STOCK",
    );
    expect(stockStatusFor({ quantity: 11, minimumStockThreshold: 10, expiryDate: inDays(400) }, NOW)).toBe(
      "IN_STOCK",
    );
  });

  it("treats a zero threshold as 'any remaining stock is fine'", () => {
    expect(stockStatusFor({ quantity: 1, minimumStockThreshold: 0, expiryDate: inDays(400) }, NOW)).toBe(
      "IN_STOCK",
    );
  });

  it("reports EXPIRED for a batch whose expiry date has passed", () => {
    expect(stockStatusFor({ ...healthy, expiryDate: inDays(-1) }, NOW)).toBe("EXPIRED");
  });

  it("reports EXPIRED even when stock is still on the shelf", () => {
    // Expiry outranks quantity: expired stock is not stock.
    expect(stockStatusFor({ ...healthy, expiryDate: inDays(-30) }, NOW)).toBe("EXPIRED");
  });

  it("reports EXPIRING_SOON inside the shared warning window", () => {
    expect(stockStatusFor({ ...healthy, expiryDate: inDays(EXPIRY_WARNING_DAYS) }, NOW)).toBe(
      "EXPIRING_SOON",
    );
    expect(stockStatusFor({ ...healthy, expiryDate: inDays(EXPIRY_WARNING_DAYS + 1) }, NOW)).toBe("IN_STOCK");
  });

  it("prefers EXPIRING_SOON over LOW_STOCK, matching the filter precedence", () => {
    expect(stockStatusFor({ quantity: 1, minimumStockThreshold: 10, expiryDate: inDays(10) }, NOW)).toBe(
      "EXPIRING_SOON",
    );
  });
});

describe("daysUntilExpiry", () => {
  it("counts whole days, negative once expired", () => {
    expect(daysUntilExpiry(inDays(10), NOW)).toBe(10);
    expect(daysUntilExpiry(inDays(-5), NOW)).toBe(-5);
  });
});

describe("reconcile", () => {
  it("matches the specified example: 12 paid + 3 free received, 5 sold, 10 remaining", () => {
    // The approval path posts ONE INWARD movement of 12 + 3 = 15, so the
    // ledger's "received" is 15 and 15 - 5 = 10 leaves the shelf. Reporting
    // 12 as the total and ignoring the 3 free would claim 12 - 5 = 7.
    const result = reconcile(
      { billReceived: 15, otherReceived: 0, sold: 5, otherSold: 0 },
      12,
      3,
      10,
    );
    expect(result.received).toBe(15);
    expect(result.paidQuantity).toBe(12);
    expect(result.freeQuantity).toBe(3);
    expect(result.sold).toBe(5);
    expect(result.remaining).toBe(10);
    expect(result.ledgerDrift).toBe(0);
  });

  it("never double counts free goods on top of what was received", () => {
    // The classic bug this guards against: adding the 3 free units to the 12
    // that already arrived, which would report 15 twice over and then show
    // 10 remaining as a 5-unit shortage.
    const correct = reconcile(
      { billReceived: 15, otherReceived: 0, sold: 5, otherSold: 0 },
      12,
      3,
      10,
    );
    const doubleCounted = reconcile(
      { billReceived: 18, otherReceived: 0, sold: 5, otherSold: 0 },
      12,
      3,
      10,
    );
    expect(correct.received).toBe(15);
    expect(doubleCounted.received).toBe(18);
    // Only one of the two balances against real stock.
    expect(correct.ledgerDrift).toBe(0);
    expect(doubleCounted.ledgerDrift).not.toBe(0);
  });

  it("matches the specified example: 25 received, 16 sold, 9 remaining", () => {
    const result = reconcile(
      { billReceived: 25, otherReceived: 0, sold: 16, otherSold: 0 },
      25,
      0,
      9,
    );
    expect(result.remaining).toBe(9);
    expect(result.ledgerDrift).toBe(0);
  });

  it("matches the live-stock walkthrough: 25 in, 16+1+4 out, 4 left", () => {
    const result = reconcile(
      { billReceived: 25, otherReceived: 0, sold: 21, otherSold: 0 },
      25,
      0,
      4,
    );
    expect(result.received).toBe(25);
    expect(result.sold).toBe(21);
    expect(result.remaining).toBe(4);
    expect(result.ledgerDrift).toBe(0);
  });

  it("keeps a manual stock-out out of the sold figure", () => {
    const result = reconcile(
      { billReceived: 30, otherReceived: 0, sold: 10, otherSold: 5 },
      30,
      0,
      15,
    );
    expect(result.sold).toBe(10);
    expect(result.otherOut).toBe(5);
    expect(result.remaining).toBe(15);
    expect(result.ledgerDrift).toBe(0);
  });

  it("includes a manual stock-in in the balance but not in received", () => {
    const result = reconcile(
      { billReceived: 10, otherReceived: 5, sold: 2, otherSold: 0 },
      10,
      0,
      13,
    );
    expect(result.received).toBe(10);
    expect(result.otherIn).toBe(5);
    expect(result.remaining).toBe(13);
    expect(result.ledgerDrift).toBe(0);
  });

  it("reports drift when the batch row and the movement trail disagree", () => {
    // remaining is taken from InventoryBatch.quantity, never recomputed, so a
    // silent disagreement has to surface instead of being hidden.
    const result = reconcile({ billReceived: 10, otherReceived: 0, sold: 0, otherSold: 0 }, 10, 0, 7);
    expect(result.remaining).toBe(7);
    expect(result.ledgerDrift).toBe(-3);
  });

  it("handles a fully sold-out batch", () => {
    const result = reconcile(
      { billReceived: 20, otherReceived: 0, sold: 20, otherSold: 0 },
      15,
      5,
      0,
    );
    expect(result.remaining).toBe(0);
    expect(result.ledgerDrift).toBe(0);
  });

  it("splits sold into online and counter without changing the total or the balance", () => {
    // The counter and the website draw from ONE pool, so the split is a
    // reporting breakdown of `sold`, not a second stock figure.
    const result = reconcile(
      { billReceived: 30, otherReceived: 0, sold: 12, otherSold: 0 },
      30,
      0,
      18,
      { online: 7, offline: 5 },
    );
    expect(result.sold).toBe(12);
    expect(result.soldOnline).toBe(7);
    expect(result.soldOffline).toBe(5);
    expect(result.remaining).toBe(18);
    expect(result.ledgerDrift).toBe(0);
  });

  it("defaults the channel split to zero for callers that only know the total", () => {
    const result = reconcile({ billReceived: 5, otherReceived: 0, sold: 2, otherSold: 0 }, 5, 0, 3);
    expect(result.soldOnline).toBe(0);
    expect(result.soldOffline).toBe(0);
    expect(result.sold).toBe(2);
  });
});
