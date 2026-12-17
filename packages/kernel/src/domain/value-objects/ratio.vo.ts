import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";
import {
  type Decimal,
  type DecimalInput,
  toCanonicalString,
  toDecimal,
} from "./decimal";

/**
 * Grandeza adimensional expressa em "vezes": patrimônio declarado que cresceu
 * 2,3x entre duas eleições, gasto 1,4x acima da mediana dos pares, participação
 * de 0,08 no total.
 *
 * Distinta de `Percentage` de propósito. As duas guardam um decimal puro, mas
 * significam coisas diferentes, e o tipo impede trocar uma pela outra — que é
 * exatamente a confusão entre `0.15` e `15` que este projeto não pode ter.
 */
export class Ratio extends ValueObject {
  private constructor(readonly value: Decimal) {
    super();
  }

  static of(value: DecimalInput): Ratio {
    return new Ratio(toDecimal(value, "ratio"));
  }

  static zero(): Ratio {
    return Ratio.of(0);
  }

  /** `numerator / denominator`, o jeito usual de uma razão aparecer. */
  static from(numerator: DecimalInput, denominator: DecimalInput): Ratio {
    const divisor = toDecimal(denominator, "denominator");
    if (divisor.isZero()) {
      throw new InvalidArgumentError(
        "Cannot build a ratio with zero denominator",
      );
    }
    return new Ratio(toDecimal(numerator, "numerator").dividedBy(divisor));
  }

  plus(other: Ratio): Ratio {
    return new Ratio(this.value.plus(other.value));
  }

  minus(other: Ratio): Ratio {
    return new Ratio(this.value.minus(other.value));
  }

  times(factor: DecimalInput): Ratio {
    return new Ratio(this.value.times(toDecimal(factor, "factor")));
  }

  compare(other: Ratio): number {
    return this.value.comparedTo(other.value);
  }

  lt(other: Ratio): boolean {
    return this.compare(other) < 0;
  }

  lte(other: Ratio): boolean {
    return this.compare(other) <= 0;
  }

  gt(other: Ratio): boolean {
    return this.compare(other) > 0;
  }

  gte(other: Ratio): boolean {
    return this.compare(other) >= 0;
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  isNegative(): boolean {
    return this.value.isNegative() && !this.value.isZero();
  }

  override equals(other: Ratio): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return this.value.equals(other.value);
  }

  override toString(): string {
    return `${this.value.toFixed(2)}x`;
  }

  toJSON(): string {
    return toCanonicalString(this.value);
  }
}
