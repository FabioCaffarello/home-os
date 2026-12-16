import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import {
  Decimal,
  toCanonicalString,
  toDecimal,
} from "../../../../../src/shared/domain/value-objects/decimal";

describe("Decimal configurado", () => {
  it("é exato onde o double não é", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(new Decimal("0.1").plus("0.2").toString()).toBe("0.3");
  });

  it("arredonda meio para cima", () => {
    expect(new Decimal("2.345").toDecimalPlaces(2).toString()).toBe("2.35");
    expect(new Decimal("2.344").toDecimalPlaces(2).toString()).toBe("2.34");
  });

  it("não vira notação exponencial em magnitudes monetárias", () => {
    expect(new Decimal("0.000000001").toFixed()).toBe("0.000000001");
    expect(new Decimal("1000000000000000").toFixed()).toBe("1000000000000000");
  });

  it("a config é local: não altera o pacote para outros consumidores", async () => {
    const { default: Global } = await import("decimal.js-light");
    expect(Global.precision).not.toBe(Decimal.precision);
  });

  it("suporta as operações que os motores precisam", () => {
    // CAGR de 5 anos sobre um crescimento de 2,5x
    expect(
      new Decimal("2.5").pow(new Decimal(1).div(5)).minus(1).toFixed(6),
    ).toBe("0.201124");
    // Desvio-padrão precisa de raiz
    expect(new Decimal("2").sqrt().toFixed(6)).toBe("1.414214");
  });
});

describe("toDecimal", () => {
  it.each(["12.34", 12.34, new Decimal("12.34")])("aceita %p", (input) => {
    expect(toDecimal(input).toString()).toBe("12.34");
  });

  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "abc",
    "",
  ])("recusa %p com erro de domínio", (input) => {
    expect(() => toDecimal(input as never)).toThrow(InvalidArgumentError);
  });

  it("a mensagem nomeia o contexto", () => {
    expect(() => toDecimal("abc", "discount_rate")).toThrow(
      /discount_rate must be/,
    );
  });
});

describe("toCanonicalString", () => {
  it("remove padding, preservando o valor", () => {
    expect(toCanonicalString(new Decimal("12.3400"))).toBe("12.34");
    expect(toCanonicalString(new Decimal("12.0"))).toBe("12");
  });

  it("igualdade no banco é igualdade numérica", () => {
    expect(toCanonicalString(new Decimal("10.00"))).toBe(
      toCanonicalString(new Decimal("10")),
    );
  });
});
