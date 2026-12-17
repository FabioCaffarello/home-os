/** Milliseconds in one calendar day. */
const DAY = 86_400_000;

/**
 * Returns the UTC midnight at the start of the date's calendar day. Calendar
 * date comparisons should use this instead of comparing instants directly.
 */
export function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Calendar days from `from` to `to`, negative when `to` is earlier. Returns
 * zero for two instants on the same UTC calendar day.
 */
export function daysBetweenUtc(from: Date, to: Date): number {
  return (startOfUtcDay(to) - startOfUtcDay(from)) / DAY;
}
