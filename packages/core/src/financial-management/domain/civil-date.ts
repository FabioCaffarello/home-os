import { ValueObject } from "@home-os/kernel";

export const EXPENSE_TIME_ZONE = "America/Sao_Paulo" as const;

/** Calendar date supplied for when an expense happened; it carries no time or timezone. */
export class CivilDate extends ValueObject {
  private constructor(readonly value: string) {
    super();
    Object.freeze(this);
  }

  static parse(value: string): CivilDate {
    const { year, month, day } = dateParts(value);
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() + 1 !== month ||
      date.getUTCDate() !== day
    )
      throw new RangeError("Expense occurrence date is invalid");
    return new CivilDate(value);
  }

  compare(other: CivilDate): number {
    return this.value < other.value ? -1 : this.value > other.value ? 1 : 0;
  }

  override toString(): string {
    return this.value;
  }

  toJSON(): string {
    return this.value;
  }
}

/** Resolves the first instant of a local civil date without inventing an occurrence time. */
export function civilDayBounds(
  date: CivilDate,
  timeZone: string,
): { start: Date; end: Date } {
  if (!(date instanceof CivilDate))
    throw new TypeError("A civil date is required");
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    calendar: "iso8601",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const { year, month, day } = dateParts(date.value);
  const current = new Date(0);
  current.setUTCHours(0, 0, 0, 0);
  current.setUTCFullYear(year, month - 1, day);
  const next = new Date(0);
  next.setUTCHours(0, 0, 0, 0);
  next.setUTCFullYear(year, month - 1, day + 1);
  const nextDate = CivilDate.parse(next.toISOString().slice(0, 10));
  const start = firstInstantOfDate(date, formatter, current.getTime());
  const end = firstInstantOfDate(nextDate, formatter, next.getTime());
  if (end <= start) throw new RangeError("Civil day timezone range is invalid");
  return { start, end };
}

export function civilDateAtInstant(instant: Date, timeZone: string): CivilDate {
  if (!(instant instanceof Date) || !Number.isFinite(instant.getTime()))
    throw new RangeError("A valid instant is required");
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      calendar: "iso8601",
      numberingSystem: "latn",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return CivilDate.parse(`${parts.year}-${parts.month}-${parts.day}`);
}

function dateParts(value: string): {
  year: number;
  month: number;
  day: number;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match)
    throw new RangeError("Expense occurrence must be an ISO civil date");
  const year = match[1];
  const month = match[2];
  const day = match[3];
  if (!year || !month || !day)
    throw new RangeError("Expense occurrence must be an ISO civil date");
  return { year: Number(year), month: Number(month), day: Number(day) };
}

function firstInstantOfDate(
  date: CivilDate,
  formatter: Intl.DateTimeFormat,
  utcDateMs: number,
): Date {
  const dateAt = (instant: number) => {
    const parts = Object.fromEntries(
      formatter
        .formatToParts(new Date(instant))
        .map((part) => [part.type, part.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  let low = utcDateMs - 36 * 60 * 60 * 1000;
  let high = utcDateMs + 36 * 60 * 60 * 1000;
  if (dateAt(low) >= date.toString() || dateAt(high) < date.toString())
    throw new RangeError("Civil day is unavailable in this timezone");
  while (high - low > 1) {
    const midpoint = low + Math.floor((high - low) / 2);
    if (dateAt(midpoint) >= date.toString()) high = midpoint;
    else low = midpoint;
  }
  if (dateAt(high) !== date.toString())
    throw new RangeError("Civil day is unavailable in this timezone");
  return new Date(high);
}
