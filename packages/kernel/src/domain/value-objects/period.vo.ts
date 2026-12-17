import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";

/**
 * As formas de período.
 *
 * Array e não união de literais soltos: o `CHECK` das tabelas que guardam
 * período deve ser gerado a partir desta lista, e uma segunda lista das mesmas
 * strings divergiria no primeiro acréscimo.
 */
export const PERIOD_KINDS = ["FY", "Q", "M", "TTM", "SPOT"] as const;

export type PeriodKind = (typeof PERIOD_KINDS)[number];

const FY_KEY = /^(\d{4})$/;
const QUARTER_KEY = /^(\d{4})-Q([1-4])$/;
const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;
const TTM_KEY = /^TTM@(\d{4}-\d{2}-\d{2})$/;
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

const MIN_YEAR = 1900;
const MAX_YEAR = 2200;

/**
 * Calendar period for a reported value: fiscal year, quarter, month, trailing
 * twelve months, or a single date. The period describes the time window; the
 * value's meaning belongs to its owning domain. Ordering compares end dates.
 * Fiscal years currently use the calendar year.
 */
export class Period extends ValueObject {
  private constructor(
    readonly kind: PeriodKind,
    readonly key: string,
    private readonly endsAt: Date,
  ) {
    super();
  }

  static fy(year: number): Period {
    assertYear(year);
    return new Period("FY", String(year), utc(year, 12, 31));
  }

  /**
   * Um mês civil. `2017-02` é fevereiro de 2017 inteiro.
   *
   * Chave `YYYY-MM`, que ordena lexicograficamente na ordem cronológica e não
   * colide com `YYYY` (exercício) nem com `YYYY-MM-DD` (leitura pontual).
   */
  static month(year: number, month: number): Period {
    assertYear(year);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new InvalidArgumentError(`Month must be 1–12, received: ${month}`);
    }
    return new Period(
      "M",
      `${year}-${String(month).padStart(2, "0")}`,
      utc(year, month, daysInMonth(year, month)),
    );
  }

  static quarter(year: number, quarter: number): Period {
    assertYear(year);
    if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
      throw new InvalidArgumentError(
        `Quarter must be 1–4, received: ${quarter}`,
      );
    }
    const lastMonth = quarter * 3;
    return new Period(
      "Q",
      `${year}-Q${quarter}`,
      utc(year, lastMonth, daysInMonth(year, lastMonth)),
    );
  }

  static ttm(asOf: Date): Period {
    const iso = assertDate(asOf);
    return new Period("TTM", `TTM@${iso}`, endOfDay(asOf));
  }

  static spot(date: Date): Period {
    const iso = assertDate(date);
    return new Period("SPOT", iso, endOfDay(date));
  }

  static parse(key: string): Period {
    const fy = FY_KEY.exec(key);
    if (fy) return Period.fy(Number(fy[1]));

    const quarter = QUARTER_KEY.exec(key);
    if (quarter) return Period.quarter(Number(quarter[1]), Number(quarter[2]));

    const month = MONTH_KEY.exec(key);
    if (month) return Period.month(Number(month[1]), Number(month[2]));

    const ttm = TTM_KEY.exec(key);
    if (ttm) return Period.ttm(new Date(`${ttm[1]}T00:00:00.000Z`));

    if (DATE_KEY.test(key))
      return Period.spot(new Date(`${key}T00:00:00.000Z`));

    throw new InvalidArgumentError(
      `Unrecognised period key: ${key}. ` +
        `Expected '2024', '2024-Q3', '2024-09', 'TTM@2024-09-30' or '2024-09-30'.`,
    );
  }

  /** Fim do período — o eixo comum que torna formas diferentes comparáveis. */
  endDate(): Date {
    return new Date(this.endsAt.getTime());
  }

  compare(other: Period): number {
    return this.endsAt.getTime() - other.endsAt.getTime();
  }

  isBefore(other: Period): boolean {
    return this.compare(other) < 0;
  }

  isAfter(other: Period): boolean {
    return this.compare(other) > 0;
  }

  override equals(other: Period): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return this.kind === other.kind && this.key === other.key;
  }

  override toString(): string {
    return this.key;
  }

  toJSON(): { kind: PeriodKind; key: string } {
    return { kind: this.kind, key: this.key };
  }
}

function assertYear(year: number): void {
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new InvalidArgumentError(
      `Year must be an integer between ${MIN_YEAR} and ${MAX_YEAR}, received: ${year}`,
    );
  }
}

/** Valida e devolve o dia em ISO, para compor a chave. */
function assertDate(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new InvalidArgumentError(`Invalid date: ${String(date)}`);
  }
  return date.toISOString().slice(0, 10);
}

function utc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
}

function endOfDay(date: Date): Date {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      23,
      59,
      59,
      999,
    ),
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
