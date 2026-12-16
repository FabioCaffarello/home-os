import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Period } from "../../../../../src/shared/domain/value-objects/period.vo";
import { PeriodRange } from "../../../../../src/shared/domain/value-objects/period-range.vo";

describe("PeriodRange", () => {
  it("exige início não posterior ao fim", () => {
    expect(() => PeriodRange.of(Period.fy(2024), Period.fy(2020))).toThrow(
      InvalidArgumentError,
    );
  });

  it("aceita intervalo de um único período", () => {
    expect(() =>
      PeriodRange.of(Period.fy(2024), Period.fy(2024)),
    ).not.toThrow();
  });

  describe("fiscalYears", () => {
    it("monta os N exercícios encerrados até o ano dado", () => {
      const range = PeriodRange.fiscalYears(2024, 10);

      expect(range.from.key).toBe("2015");
      expect(range.to.key).toBe("2024");
    });

    it("um único exercício", () => {
      const range = PeriodRange.fiscalYears(2024, 1);

      expect(range.from.key).toBe("2024");
      expect(range.to.key).toBe("2024");
    });

    it.each([0, -1, 2.5])("recusa contagem %p", (count) => {
      expect(() => PeriodRange.fiscalYears(2024, count)).toThrow(
        InvalidArgumentError,
      );
    });
  });

  describe("contains", () => {
    const range = PeriodRange.fiscalYears(2024, 5); // 2020..2024

    it("inclui os extremos", () => {
      expect(range.contains(Period.fy(2020))).toBe(true);
      expect(range.contains(Period.fy(2024))).toBe(true);
    });

    it("exclui fora do intervalo", () => {
      expect(range.contains(Period.fy(2019))).toBe(false);
      expect(range.contains(Period.fy(2025))).toBe(false);
    });

    it("aceita trimestre dentro do intervalo anual", () => {
      expect(range.contains(Period.quarter(2022, 2))).toBe(true);
    });
  });

  it("igualdade compara os dois extremos", () => {
    expect(
      PeriodRange.fiscalYears(2024, 5).equals(
        PeriodRange.of(Period.fy(2020), Period.fy(2024)),
      ),
    ).toBe(true);
    expect(PeriodRange.fiscalYears(2024, 5).equals(null as never)).toBe(false);
  });

  it("serializa as chaves", () => {
    expect(PeriodRange.fiscalYears(2024, 3).toJSON()).toStrictEqual({
      from: "2022",
      to: "2024",
    });
    expect(PeriodRange.fiscalYears(2024, 3).toString()).toBe("2022..2024");
  });
});
