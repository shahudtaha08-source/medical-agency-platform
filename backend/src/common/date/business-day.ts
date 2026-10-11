/**
 * Business-day boundaries for the agency's operating timezone.
 *
 * The business operates in India, which observes a fixed UTC+05:30 offset with
 * no daylight saving. Register date filters receive a single calendar day from
 * the UI — a `YYYY-MM-DD` value from an `<input type="date">`. Interpreting that
 * as UTC midnight shifts the effective window by 5.5 hours: a record sold at
 * 03:00 IST on the 5th is stored as 21:30 UTC on the 4th and would be excluded
 * from a "5th" query, while the "4th" query would wrongly include it.
 *
 * Every server-side register therefore derives its inclusive bounds from THIS
 * module so the whole platform agrees on what a business day is.
 *
 * KEEP IN SYNC: India has never used daylight saving, so a constant offset is
 * exact. If the business ever moves outside a fixed-offset zone this module must
 * gain real timezone rules (e.g. IANA `Asia/Kolkata` with DST); adding a
 * configurable setting today would be unnecessary indirection.
 */
export const BUSINESS_UTC_OFFSET_MINUTES = 330;

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})/;

/** Reduce an ISO date or date-time string to its `YYYY-MM-DD` calendar day. */
function parseDay(value: string): string | null {
  const match = DATE_ONLY_PATTERN.exec(value.trim());
  if (!match) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/** Shift a UTC instant by the business offset, or null when unparseable. */
function shiftToBusinessZone(isoUtc: string): Date | null {
  const parsed = new Date(isoUtc);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getTime() - BUSINESS_UTC_OFFSET_MINUTES * 60_000);
}

/**
 * First instant of the business day `value` (local 00:00:00.000).
 * A date-only string treats the client's calendar day as an IST day.
 */
export function businessDayStart(value: string): Date | null {
  const day = parseDay(value);
  return day ? shiftToBusinessZone(`${day}T00:00:00.000Z`) : null;
}

/**
 * Last instant of the business day `value` (local 23:59:59.999), inclusive.
 */
export function businessDayEnd(value: string): Date | null {
  const day = parseDay(value);
  return day ? shiftToBusinessZone(`${day}T23:59:59.999Z`) : null;
}

/**
 * Inclusive `gte`/`lte` bounds for a business-day range. Returns `undefined`
 * when neither bound is supplied (so callers never emit an empty filter) and
 * simply omits whichever bound cannot be parsed.
 */
export function businessDayRange(
  from?: string,
  to?: string,
): { gte?: Date; lte?: Date } | undefined {
  const gte = from ? businessDayStart(from) : null;
  const lte = to ? businessDayEnd(to) : null;
  if (!gte && !lte) return undefined;
  return { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) };
}
