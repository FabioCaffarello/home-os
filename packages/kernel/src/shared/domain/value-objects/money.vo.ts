import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";
import { assertCurrency, type Currency } from "./currency";
import {
  type Decimal,
  type DecimalInput,
  toCanonicalString,
  toDecimal,
} from "./decimal";
import { Ratio } from "./ratio.vo";

/**
 * Valor monetário: quantia decimal exata + moeda.
 *
 * Imutável. Operação entre moedas diferentes lança — somar reais com dólares
 * sem taxa explícita é o tipo de erro que o sistema existe para impedir. A
 * conversão acontece em outro lugar, com um `Measurement` da taxa de câmbio e
 * sua procedência.
 */
export class Money extends ValueObject {
  private constructor(
    readonly amount: Decimal,
    readonly currency: Currency,
  ) {
    super();
  }

  static of(amount: DecimalInput, currency: Currency): Money {
    assertCurrency(currency);
    return new Money(toDecimal(amount, "amount"), currency);
  }

  static zero(currency: Currency): Money {
    return Money.of(0, currency);
  }

  static min(a: Money, b: Money): Money {
    return a.lte(b) ? a : b;
  }

  static max(a: Money, b: Money): Money {
    return a.gte(b) ? a : b;
  }

  plus(other: Money): Money {
    return new Money(
      this.amount.plus(this.sameCurrency(other, "add")),
      this.currency,
    );
  }

  minus(other: Money): Money {
    return new Money(
      this.amount.minus(this.sameCurrency(other, "subtract")),
      this.currency,
    );
  }

  times(factor: DecimalInput): Money {
    return new Money(
      this.amount.times(toDecimal(factor, "factor")),
      this.currency,
    );
  }

  dividedBy(divisor: DecimalInput): Money {
    const value = toDecimal(divisor, "divisor");
    if (value.isZero()) {
      throw new InvalidArgumentError("Cannot divide money by zero");
    }
    return new Money(this.amount.dividedBy(value), this.currency);
  }

  /** Quanto este valor representa do outro. Base de participação e de variação. */
  ratioTo(other: Money): Ratio {
    const divisor = this.sameCurrency(other, "compare");
    if (divisor.isZero()) {
      throw new InvalidArgumentError("Cannot compute a ratio against zero");
    }
    return Ratio.of(this.amount.dividedBy(divisor));
  }

  negated(): Money {
    return new Money(this.amount.negated(), this.currency);
  }

  abs(): Money {
    return new Money(this.amount.absoluteValue(), this.currency);
  }

  /** Arredonda para casas decimais. Só na borda — nunca no meio de uma conta. */
  round(decimalPlaces = 2): Money {
    return new Money(this.amount.toDecimalPlaces(decimalPlaces), this.currency);
  }

  compare(other: Money): number {
    return this.amount.comparedTo(this.sameCurrency(other, "compare"));
  }

  lt(other: Money): boolean {
    return this.compare(other) < 0;
  }

  lte(other: Money): boolean {
    return this.compare(other) <= 0;
  }

  gt(other: Money): boolean {
    return this.compare(other) > 0;
  }

  gte(other: Money): boolean {
    return this.compare(other) >= 0;
  }

  isZero(): boolean {
    return this.amount.isZero();
  }

  isNegative(): boolean {
    return this.amount.isNegative() && !this.amount.isZero();
  }

  isPositive(): boolean {
    return this.amount.isPositive() && !this.amount.isZero();
  }

  /** Igualdade numérica: `10.00` é igual a `10`. */
  override equals(other: Money): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return this.currency === other.currency && this.amount.equals(other.amount);
  }

  toFixed(decimalPlaces = 2): string {
    return this.amount.toFixed(decimalPlaces);
  }

  override toString(): string {
    return `${this.toFixed()} ${this.currency}`;
  }

  toJSON(): { amount: string; currency: Currency } {
    return { amount: toCanonicalString(this.amount), currency: this.currency };
  }

  private sameCurrency(other: Money, operation: string): Decimal {
    if (other.currency !== this.currency) {
      throw new InvalidArgumentError(
        `Cannot ${operation} ${other.currency} to ${this.currency}: ` +
          "convert explicitly, with a quoted exchange rate.",
      );
    }
    return other.amount;
  }
}
