import { ValueObject } from "../value-object";
import {
  type Decimal,
  type DecimalInput,
  toCanonicalString,
  toDecimal,
} from "./decimal";
import type { Money } from "./money.vo";
import { Ratio } from "./ratio.vo";

/**
 * Taxa expressa em percentual: presença em 18% das sessões, 25% das despesas
 * sem nota fiscal, 6,4% das doações vindas de um único doador.
 *
 * **Guarda sempre a fração** (`0.18`), nunca o número do percentual (`18`).
 * A distinção entre as duas leituras é a fonte clássica de erro em código
 * numérico, e aqui ela é resolvida no construtor: não existe `new
 * Percentage(18)` ambíguo — só `fromPercent(18)` ou `fromFraction(0.18)`.
 */
export class Percentage extends ValueObject {
  private constructor(readonly fraction: Decimal) {
    super();
  }

  /** `Percentage.fromPercent(18)` → 18%. */
  static fromPercent(percent: DecimalInput): Percentage {
    return new Percentage(toDecimal(percent, "percent").dividedBy(100));
  }

  /** `Percentage.fromFraction(0.18)` → 18%. */
  static fromFraction(fraction: DecimalInput): Percentage {
    return new Percentage(toDecimal(fraction, "fraction"));
  }

  static fromRatio(ratio: Ratio): Percentage {
    return new Percentage(ratio.value);
  }

  static zero(): Percentage {
    return Percentage.fromFraction(0);
  }

  /**
   * Variação relativa entre dois valores: `(to − from) / from`.
   *
   * É a conta por trás de crescimento e de variação entre dois períodos.
   */
  static change(from: Money, to: Money): Percentage {
    return new Percentage(to.minus(from).ratioTo(from).value);
  }

  asPercent(): Decimal {
    return this.fraction.times(100);
  }

  asRatio(): Ratio {
    return Ratio.of(this.fraction);
  }

  /** Aplica o percentual sobre um valor: `Percentage.fromPercent(25).of(total)`. */
  of(money: Money): Money {
    return money.times(this.fraction);
  }

  plus(other: Percentage): Percentage {
    return new Percentage(this.fraction.plus(other.fraction));
  }

  minus(other: Percentage): Percentage {
    return new Percentage(this.fraction.minus(other.fraction));
  }

  compare(other: Percentage): number {
    return this.fraction.comparedTo(other.fraction);
  }

  lt(other: Percentage): boolean {
    return this.compare(other) < 0;
  }

  lte(other: Percentage): boolean {
    return this.compare(other) <= 0;
  }

  gt(other: Percentage): boolean {
    return this.compare(other) > 0;
  }

  gte(other: Percentage): boolean {
    return this.compare(other) >= 0;
  }

  isZero(): boolean {
    return this.fraction.isZero();
  }

  isNegative(): boolean {
    return this.fraction.isNegative() && !this.fraction.isZero();
  }

  override equals(other: Percentage): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return this.fraction.equals(other.fraction);
  }

  override toString(): string {
    return `${this.asPercent().toFixed(2)}%`;
  }

  /** Persistido como fração — `"0.1800"` e não `"18"`. */
  toJSON(): string {
    return toCanonicalString(this.fraction);
  }
}
