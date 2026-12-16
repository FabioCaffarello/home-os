import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Decimal } from "../../../../../src/shared/domain/value-objects/decimal";
import { Money } from "../../../../../src/shared/domain/value-objects/money.vo";
import { Percentage } from "../../../../../src/shared/domain/value-objects/percentage.vo";
import { Ratio } from "../../../../../src/shared/domain/value-objects/ratio.vo";

import { measurementValue } from "../../../../../src/shared/domain/provenance/measurement-value";

describe("measurementValue — o VO que a unidade exige, a partir do texto da fonte", () => {
  it("MONEY vira Money, na moeda informada", () => {
    const value = measurementValue("MONEY", "1234.56", "BRL");

    expect(value).toBeInstanceOf(Money);
    expect((value as Money).equals(Money.of("1234.56", "BRL"))).toBe(true);
  });

  it("MONEY sem moeda é recusado, dizendo o valor que chegou", () => {
    // Um valor monetário sem moeda não é um valor: é um número esperando um
    // palpite.
    expect(() => measurementValue("MONEY", "10", null)).toThrow(
      InvalidArgumentError,
    );
    expect(() => measurementValue("MONEY", "10", null)).toThrow(/10/);
  });

  it("PERCENT lê pontos percentuais, como a fonte escreve, e guarda a fração", () => {
    // "15.05" é 15,05% de comparecimento — e não 1505%.
    const value = measurementValue("PERCENT", "15.05", null) as Percentage;

    expect(value).toBeInstanceOf(Percentage);
    expect(value.fraction.toString()).toBe("0.1505");
    expect(value.equals(Percentage.fromPercent("15.05"))).toBe(true);
  });

  it.each(["RATIO", "X_TIMES"] as const)("%s vira Ratio", (unit) => {
    const value = measurementValue(unit, "3.2", null);

    expect(value).toBeInstanceOf(Ratio);
    expect((value as Ratio).equals(Ratio.of("3.2"))).toBe(true);
  });

  it.each(["COUNT", "YEARS"] as const)(
    "%s vira Decimal, sem passar por Number",
    (unit) => {
      // Um valor que a fonte manda como texto chega ao VO como texto: a casa
      // decimal que o ponto flutuante perderia não se perde aqui.
      const value = measurementValue(
        unit,
        "0.1000000000000000055511151231257827",
        null,
      );

      expect(value).toBeInstanceOf(Decimal);
      expect((value as Decimal).toString()).toBe(
        "0.1000000000000000055511151231257827",
      );
    },
  );
});
