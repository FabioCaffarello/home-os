import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Ratio } from "../../../../../src/shared/domain/value-objects/ratio.vo";

describe("Ratio", () => {
  it('representa grandezas em "vezes"', () => {
    expect(Ratio.of("12.5").toString()).toBe("12.50x");
  });

  it("from calcula numerador sobre denominador", () => {
    // Patrimônio declarado na eleição atual / na anterior
    expect(Ratio.from(4600, 2000).toJSON()).toBe("2.3");
  });

  it("recusa denominador zero", () => {
    expect(() => Ratio.from(10, 0)).toThrow(InvalidArgumentError);
  });

  it("soma, subtrai e multiplica", () => {
    expect(Ratio.of(2).plus(Ratio.of(3)).toJSON()).toBe("5");
    expect(Ratio.of(5).minus(Ratio.of(3)).toJSON()).toBe("2");
    expect(Ratio.of(2).times(3).toJSON()).toBe("6");
  });

  it("compara e ordena", () => {
    expect(Ratio.of(1).lt(Ratio.of(2))).toBe(true);
    expect(Ratio.of(2).lte(Ratio.of(2))).toBe(true);
    expect(Ratio.of(3).gt(Ratio.of(2))).toBe(true);
    expect(Ratio.of(2).gte(Ratio.of(2))).toBe(true);
    expect(Ratio.of(1).compare(Ratio.of(2))).toBeLessThan(0);
  });

  it("sinal", () => {
    expect(Ratio.zero().isZero()).toBe(true);
    expect(Ratio.of(-1).isNegative()).toBe(true);
    expect(Ratio.zero().isNegative()).toBe(false);
  });

  it("igualdade é numérica", () => {
    expect(Ratio.of("2.50").equals(Ratio.of("2.5"))).toBe(true);
    expect(Ratio.of(2).equals(null as never)).toBe(false);
  });

  it("recusa entrada não finita", () => {
    expect(() => Ratio.of(Number.NaN)).toThrow(InvalidArgumentError);
  });
});
