import { Prisma } from "@prisma/client";
import { toPaise } from "./money";

/**
 * Money conversion (Phase 4.2). Razorpay charges in the SMALLEST currency unit
 * (paise): ₹100.50 → 10050. All conversions are done on the exact Decimal
 * record — NEVER floating-point — and amounts that cannot be represented
 * exactly in paise (or exceed the safe integer range) are rejected so a
 * rounding bug can never charge a customer a paisa more or less.
 */

describe("toPaise", () => {
  it("converts ₹100.50 → 10050 (exact, no float)", () => {
    expect(toPaise(new Prisma.Decimal("100.50"))).toBe(10050);
    expect(toPaise("100.50")).toBe(10050);
  });

  it("converts whole rupees", () => {
    expect(toPaise(new Prisma.Decimal("180"))).toBe(18000);
    expect(toPaise(new Prisma.Decimal("1"))).toBe(100);
    expect(toPaise("999.99")).toBe(99999);
  });

  it("accepts the decimal-string forms the order layer produces", () => {
    expect(toPaise("45.00")).toBe(4500);
    expect(toPaise("0.01")).toBe(1);
    expect(toPaise("0.99")).toBe(99);
  });

  it("rejects more than two decimal places — never silently rounds a charge", () => {
    expect(() => toPaise(new Prisma.Decimal("100.505"))).toThrow(RangeError);
    expect(() => toPaise("0.001")).toThrow(RangeError);
    expect(() => toPaise("10.0001")).toThrow(RangeError);
  });

  it("rejects zero and negative amounts", () => {
    expect(() => toPaise(new Prisma.Decimal("0"))).toThrow(RangeError);
    expect(() => toPaise(new Prisma.Decimal("0.00"))).toThrow(RangeError);
    expect(() => toPaise("-5")).toThrow(RangeError);
  });

  it("rejects non-finite or non-numeric inputs", () => {
    expect(() => toPaise(new Prisma.Decimal(NaN))).toThrow(RangeError);
    expect(() => toPaise("abc" as never)).toThrow();
  });

  it("accepts the largest amount whose paise still fits the safe integer range", () => {
    expect(toPaise(new Prisma.Decimal("90071992547409.91"))).toBe(9007199254740991);
  });

  it("rejects amounts pushing paise beyond the safe integer range", () => {
    expect(() => toPaise(new Prisma.Decimal("90071992547409.92"))).toThrow(RangeError);
    expect(() => toPaise(new Prisma.Decimal("90071992547409.95"))).toThrow(RangeError);
    expect(() => toPaise(new Prisma.Decimal("100000000000000.00"))).toThrow(RangeError);
  });
});