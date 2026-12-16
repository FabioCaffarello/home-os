import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Money } from "../../../../../src/shared/domain/value-objects/money.vo";

const brl = (amount: string | number) => Money.of(amount, "BRL");
const usd = (amount: string | number) => Money.of(amount, "USD");

describe("Money", () => {
  describe("aritmética exata", () => {
    it("não sofre do erro de ponto flutuante", () => {
      // 0.1 + 0.2 === 0.30000000000000004 em IEEE-754. É a razão de este VO existir.
      expect(brl("0.1").plus(brl("0.2")).equals(brl("0.3"))).toBe(true);
      expect(brl("0.1").plus(brl("0.2")).toJSON().amount).toBe("0.3");
    });

    it("soma, subtrai, multiplica e divide", () => {
      expect(brl(10).plus(brl(5)).toFixed()).toBe("15.00");
      expect(brl(10).minus(brl(5)).toFixed()).toBe("5.00");
      expect(brl(10).times("1.5").toFixed()).toBe("15.00");
      expect(brl(10).dividedBy(4).toFixed()).toBe("2.50");
    });

    it("preserva precisão em cadeia longa de operações", () => {
      let value = brl("1000");
      for (let i = 0; i < 100; i += 1) {
        value = value.dividedBy(3).times(3);
      }
      expect(value.round(2).toFixed()).toBe("1000.00");
    });

    it("recusa divisão por zero", () => {
      expect(() => brl(10).dividedBy(0)).toThrow(InvalidArgumentError);
    });
  });

  describe("moedas diferentes", () => {
    it.each([
      ["soma", (a: Money, b: Money) => a.plus(b)],
      ["subtração", (a: Money, b: Money) => a.minus(b)],
      ["comparação", (a: Money, b: Money) => a.compare(b)],
      ["razão", (a: Money, b: Money) => a.ratioTo(b)],
    ])("%s entre BRL e USD lança", (_label, operation) => {
      expect(() => operation(brl(10), usd(10))).toThrow(InvalidArgumentError);
    });

    it("a mensagem exige conversão explícita", () => {
      expect(() => brl(10).plus(usd(10))).toThrow(/convert explicitly/);
    });

    it("valores iguais em moedas diferentes não são iguais", () => {
      expect(brl(10).equals(usd(10))).toBe(false);
    });
  });

  describe("igualdade", () => {
    it("é numérica, não textual", () => {
      expect(brl("10.00").equals(brl("10"))).toBe(true);
      expect(brl("10.000").equals(brl(10))).toBe(true);
    });

    it("distingue valores diferentes", () => {
      expect(brl("10.01").equals(brl("10"))).toBe(false);
    });

    it("lida com null e undefined", () => {
      expect(brl(10).equals(null as never)).toBe(false);
      expect(brl(10).equals(undefined as never)).toBe(false);
    });
  });

  describe("comparação", () => {
    it("ordena", () => {
      expect(brl(1).lt(brl(2))).toBe(true);
      expect(brl(2).lte(brl(2))).toBe(true);
      expect(brl(3).gt(brl(2))).toBe(true);
      expect(brl(2).gte(brl(2))).toBe(true);
    });

    it("min e max, independentemente da ordem dos argumentos", () => {
      expect(Money.min(brl(1), brl(2)).toFixed()).toBe("1.00");
      expect(Money.min(brl(2), brl(1)).toFixed()).toBe("1.00");
      expect(Money.max(brl(1), brl(2)).toFixed()).toBe("2.00");
      expect(Money.max(brl(2), brl(1)).toFixed()).toBe("2.00");
    });
  });

  describe("sinal", () => {
    it("zero não é positivo nem negativo", () => {
      const zero = Money.zero("BRL");
      expect(zero.isZero()).toBe(true);
      expect(zero.isPositive()).toBe(false);
      expect(zero.isNegative()).toBe(false);
    });

    it("negated e abs", () => {
      expect(brl(10).negated().isNegative()).toBe(true);
      expect(brl(-10).abs().toFixed()).toBe("10.00");
    });
  });

  describe("razão entre valores", () => {
    it("calcula a participação de uma parte no total", () => {
      expect(brl(2500).ratioTo(brl(10_000)).toJSON()).toBe("0.25");
    });

    it("recusa denominador zero", () => {
      expect(() => brl(10).ratioTo(Money.zero("BRL"))).toThrow(
        InvalidArgumentError,
      );
    });
  });

  describe("entrada inválida", () => {
    it.each([Number.NaN, Number.POSITIVE_INFINITY, "abc", ""])(
      "recusa %p",
      (invalid) => {
        expect(() => Money.of(invalid as never, "BRL")).toThrow(
          InvalidArgumentError,
        );
      },
    );

    it("recusa moeda desconhecida", () => {
      expect(() => Money.of(10, "EUR" as never)).toThrow(InvalidArgumentError);
    });
  });

  describe("serialização", () => {
    it("toJSON usa forma decimal canônica, sem padding", () => {
      expect(brl("12.3400").toJSON()).toStrictEqual({
        amount: "12.34",
        currency: "BRL",
      });
    });

    it("toFixed formata para exibição", () => {
      expect(brl("12.3456").toFixed()).toBe("12.35");
      expect(brl("12.3456").toFixed(4)).toBe("12.3456");
    });

    it("round arredonda meio para cima", () => {
      expect(brl("12.345").round(2).toFixed()).toBe("12.35");
      expect(brl("12.344").round(2).toFixed()).toBe("12.34");
    });

    it("toString inclui a moeda", () => {
      expect(brl("12.34").toString()).toBe("12.34 BRL");
    });

    it("não usa notação exponencial em magnitudes monetárias", () => {
      expect(brl("0.0000001").toJSON().amount).toBe("0.0000001");
      expect(brl("9999999999999").toJSON().amount).toBe("9999999999999");
    });
  });

  it("é imutável: operações devolvem novas instâncias", () => {
    const original = brl(10);
    const result = original.plus(brl(5));

    expect(original.toFixed()).toBe("10.00");
    expect(result).not.toBe(original);
  });
});
