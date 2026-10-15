import {
  BUSINESS_UTC_OFFSET_MINUTES,
  businessDayEnd,
  businessDayRange,
  businessDayStart,
} from "./business-day";

describe("business-day boundaries (IST, fixed UTC+05:30)", () => {
  it("uses the India offset and never a configurable timezone", () => {
    expect(BUSINESS_UTC_OFFSET_MINUTES).toBe(330);
  });

  it("start is local 00:00:00.000 IST = previous day 18:30 UTC", () => {
    expect(businessDayStart("2026-09-05")).toEqual(new Date("2026-09-04T18:30:00.000Z"));
  });

  it("end is local 23:59:59.999 IST = same day 18:29:59.999 UTC", () => {
    expect(businessDayEnd("2026-09-05")).toEqual(new Date("2026-09-05T18:29:59.999Z"));
  });

  it("includes a sale in the early IST morning that UTC midnight would drop", () => {
    // 03:00 IST on the 5th is stored as 21:30 UTC on the 4th.
    const soldEarlyOnThe5th = new Date("2026-09-04T21:30:00.000Z");
    const start = businessDayStart("2026-09-05")!;
    const end = businessDayEnd("2026-09-05")!;

    expect(soldEarlyOnThe5th.getTime()).toBeGreaterThanOrEqual(start.getTime());
    expect(soldEarlyOnThe5th.getTime()).toBeLessThanOrEqual(end.getTime());
    // The old UTC-midnight window would have excluded it.
    expect(soldEarlyOnThe5th.getTime()).toBeLessThan(new Date("2026-09-05T00:00:00.000Z").getTime());
  });

  it("excludes the next IST day that UTC midnight would wrongly include", () => {
    // 00:15 IST on the 6th is stored as 18:45 UTC on the 5th.
    const justAfterMidnightNextDay = new Date("2026-09-05T18:45:00.000Z");
    const end = businessDayEnd("2026-09-05")!;

    expect(justAfterMidnightNextDay.getTime()).toBeGreaterThan(end.getTime());
    // The old UTC-midnight window would have included it.
    expect(justAfterMidnightNextDay.getTime()).toBeLessThan(new Date("2026-09-05T23:59:59.999Z").getTime());
  });

  it("keeps the exact boundary instants inside the day", () => {
    const start = businessDayStart("2026-09-05")!.getTime();
    const end = businessDayEnd("2026-09-05")!.getTime();

    expect(start).toBeLessThanOrEqual(new Date("2026-09-04T18:30:00.000Z").getTime());
    expect(end).toBeGreaterThanOrEqual(new Date("2026-09-05T18:29:59.999Z").getTime());
    // One millisecond after the end belongs to the next day.
    expect(end + 1).toBe(new Date("2026-09-05T18:30:00.000Z").getTime());
  });

  it("accepts a full ISO timestamp by truncating to its business day", () => {
    expect(businessDayStart("2026-09-05T10:00:00.000Z")).toEqual(businessDayStart("2026-09-05"));
    expect(businessDayEnd("2026-09-05T23:00:00Z")).toEqual(businessDayEnd("2026-09-05"));
  });

  it("returns null for unparseable days", () => {
    expect(businessDayStart("not-a-date")).toBeNull();
    expect(businessDayEnd("")).toBeNull();
  });

  describe("businessDayRange", () => {
    it("returns undefined when neither bound is given (never an empty filter)", () => {
      expect(businessDayRange()).toBeUndefined();
      expect(businessDayRange(undefined, undefined)).toBeUndefined();
    });

    it("returns only the supplied bounds", () => {
      expect(businessDayRange("2026-09-01")).toEqual({
        gte: new Date("2026-08-31T18:30:00.000Z"),
      });
      expect(businessDayRange(undefined, "2026-09-30")).toEqual({
        lte: new Date("2026-09-30T18:29:59.999Z"),
      });
      expect(businessDayRange("2026-09-01", "2026-09-30")).toEqual({
        gte: new Date("2026-08-31T18:30:00.000Z"),
        lte: new Date("2026-09-30T18:29:59.999Z"),
      });
    });

    it("omits a bound that cannot be parsed instead of emitting null", () => {
      expect(businessDayRange("garbage", "2026-09-30")).toEqual({
        lte: new Date("2026-09-30T18:29:59.999Z"),
      });
      expect(businessDayRange("garbage", "garbage")).toBeUndefined();
    });
  });
});
