import { describe, expect, it } from "vitest";

import { Money } from "../../../../../src/shared/domain/value-objects/money.vo";
import { Percentage } from "../../../../../src/shared/domain/value-objects/percentage.vo";
import { Ratio } from "../../../../../src/shared/domain/value-objects/ratio.vo";

describe("Percentage", () => {
  describe('as duas leituras de "15%"', () => {
    it("fromPercent e fromFraction chegam ao mesmo valor", () => {
      expect(
        Percentage.fromPercent(15).equals(Percentage.fromFraction("0.15")),
      ).toBe(true);
    });

    it("guarda a fração, não o número do percentual", () => {
      expect(Percentage.fromPercent(15).fraction.toString()).toBe("0.15");
      expect(Percentage.fromPercent(15).asPercent().toString()).toBe("15");
    });

    it("persiste como fração", () => {
      expect(Percentage.fromPercent(18).toJSON()).toBe("0.18");
    });

    it("exibe como percentual", () => {
      expect(Percentage.fromFraction("0.184").toString()).toBe("18.40%");
    });
  });

  describe("aplicação sobre valores", () => {
    it("calcula a parcela de um montante", () => {
      const mos = Percentage.fromPercent(25);
      expect(mos.of(Money.of(100, "BRL")).toFixed()).toBe("25.00");
    });

    it("preserva a moeda", () => {
      expect(Percentage.fromPercent(10).of(Money.of(100, "USD")).currency).toBe(
        "USD",
      );
    });
  });

  describe("change", () => {
    it("mede a variação relativa entre dois valores", () => {
      const from = Money.of(100, "BRL");
      const to = Money.of(120, "BRL");

      expect(Percentage.change(from, to).asPercent().toString()).toBe("20");
    });

    it("variação negativa quando o valor cai", () => {
      const change = Percentage.change(
        Money.of(100, "BRL"),
        Money.of(75, "BRL"),
      );

      expect(change.isNegative()).toBe(true);
      expect(change.asPercent().toString()).toBe("-25");
    });

    it("serve para folga sob um teto: gasto abaixo do limite", () => {
      const limit = Money.of(50, "BRL");
      const spent = Money.of(35, "BRL");

      // (50 − 35) / 50 = 30%
      const slack = Percentage.fromRatio(limit.minus(spent).ratioTo(limit));
      expect(slack.asPercent().toString()).toBe("30");
    });
  });

  describe("aritmética e ordem", () => {
    it("soma e subtrai", () => {
      expect(
        Percentage.fromPercent(10)
          .plus(Percentage.fromPercent(5))
          .asPercent()
          .toString(),
      ).toBe("15");
      expect(
        Percentage.fromPercent(10)
          .minus(Percentage.fromPercent(5))
          .asPercent()
          .toString(),
      ).toBe("5");
    });

    it("compara", () => {
      const low = Percentage.fromPercent(10);
      const high = Percentage.fromPercent(20);

      expect(low.lt(high)).toBe(true);
      expect(low.lte(low)).toBe(true);
      expect(high.gt(low)).toBe(true);
      expect(high.gte(high)).toBe(true);
    });

    it("zero", () => {
      expect(Percentage.zero().isZero()).toBe(true);
      expect(Percentage.zero().isNegative()).toBe(false);
    });
  });

  it("converte de e para Ratio sem perda", () => {
    const ratio = Ratio.of("0.075");

    expect(Percentage.fromRatio(ratio).asRatio().equals(ratio)).toBe(true);
  });

  it("igualdade é numérica", () => {
    expect(
      Percentage.fromFraction("0.1500").equals(Percentage.fromPercent(15)),
    ).toBe(true);
    expect(Percentage.fromPercent(15).equals(null as never)).toBe(false);
  });
});
