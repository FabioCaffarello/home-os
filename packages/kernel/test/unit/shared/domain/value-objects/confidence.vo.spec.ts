import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Confidence } from "../../../../../src/shared/domain/value-objects/confidence.vo";

const high = () => Confidence.of("HIGH", "10 anos de histórico completo");
const low = () => Confidence.of("LOW", "apenas 3 exercícios disponíveis");

describe("Confidence", () => {
  it("exige justificativa", () => {
    expect(() => Confidence.of("HIGH", "")).toThrow(InvalidArgumentError);
    expect(() => Confidence.of("HIGH", "   ")).toThrow(InvalidArgumentError);
  });

  it("normaliza a justificativa", () => {
    expect(Confidence.of("HIGH", "  histórico completo  ").rationale).toBe(
      "histórico completo",
    );
  });

  it("recusa nível desconhecido", () => {
    expect(() => Confidence.of("VERY_HIGH" as never, "motivo")).toThrow(
      InvalidArgumentError,
    );
  });

  describe("ordem", () => {
    it("LOW < MEDIUM < HIGH", () => {
      const medium = Confidence.of("MEDIUM", "7 anos");

      expect(low().compare(medium)).toBeLessThan(0);
      expect(medium.compare(high())).toBeLessThan(0);
    });

    it("isAtLeast", () => {
      expect(high().isAtLeast("MEDIUM")).toBe(true);
      expect(low().isAtLeast("MEDIUM")).toBe(false);
      expect(high().isAtLeast("HIGH")).toBe(true);
    });

    it("weakest devolve o elo mais fraco", () => {
      // Uma conclusão não é mais confiável que o pior dos seus insumos.
      expect(Confidence.weakest(high(), low()).level).toBe("LOW");
      expect(Confidence.weakest(low(), high()).level).toBe("LOW");
    });
  });

  it("igualdade considera nível e justificativa", () => {
    expect(high().equals(high())).toBe(true);
    expect(high().equals(Confidence.of("HIGH", "outro motivo"))).toBe(false);
    expect(high().equals(null as never)).toBe(false);
    expect(high().equals(undefined as never)).toBe(false);
  });

  it("serializa nível e justificativa", () => {
    expect(high().toJSON()).toStrictEqual({
      level: "HIGH",
      rationale: "10 anos de histórico completo",
    });
    expect(high().toString()).toBe("HIGH");
  });
});
