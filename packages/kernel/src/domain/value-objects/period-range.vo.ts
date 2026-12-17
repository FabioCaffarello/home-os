import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";
import { Period } from "./period.vo";

/**
 * Intervalo de períodos. É o que um port de séries recebe ao pedir
 * "despesas dos últimos 10 exercícios".
 */
export class PeriodRange extends ValueObject {
  private constructor(
    readonly from: Period,
    readonly to: Period,
  ) {
    super();
  }

  static of(from: Period, to: Period): PeriodRange {
    if (from.isAfter(to)) {
      throw new InvalidArgumentError(
        `Period range start must not be after its end: ${from.key} > ${to.key}`,
      );
    }
    return new PeriodRange(from, to);
  }

  /** Os `count` exercícios encerrados até `endYear`, inclusive. */
  static fiscalYears(endYear: number, count: number): PeriodRange {
    if (!Number.isInteger(count) || count < 1) {
      throw new InvalidArgumentError(
        `Fiscal year count must be a positive integer, received: ${count}`,
      );
    }
    return PeriodRange.of(Period.fy(endYear - count + 1), Period.fy(endYear));
  }

  contains(period: Period): boolean {
    return !period.isBefore(this.from) && !period.isAfter(this.to);
  }

  override equals(other: PeriodRange): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return this.from.equals(other.from) && this.to.equals(other.to);
  }

  override toString(): string {
    return `${this.from.key}..${this.to.key}`;
  }

  toJSON(): { from: string; to: string } {
    return { from: this.from.key, to: this.to.key };
  }
}
