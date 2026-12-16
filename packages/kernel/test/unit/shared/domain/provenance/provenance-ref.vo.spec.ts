import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { PROVENANCE_KINDS } from "../../../../../src/shared/domain/provenance/provenance-kind";
import { ProvenanceRef } from "../../../../../src/shared/domain/provenance/provenance-ref.vo";

describe("ProvenanceRef", () => {
  it.each(PROVENANCE_KINDS)("aceita o tipo %s", (kind) => {
    expect(ProvenanceRef.of(kind, "despesas_gabinete@2024").kind).toBe(kind);
  });

  it("normaliza a referência", () => {
    expect(ProvenanceRef.of("OBSERVED", "  despesas_gabinete@2024 ").ref).toBe(
      "despesas_gabinete@2024",
    );
  });

  it("exige referência não vazia", () => {
    expect(() => ProvenanceRef.of("OBSERVED", "   ")).toThrow(
      /requires a reference/,
    );
  });

  it("recusa tipo desconhecido", () => {
    expect(() => ProvenanceRef.of("GUESSED" as never, "x")).toThrow(
      InvalidArgumentError,
    );
  });

  it("igualdade compara tipo e referência", () => {
    const ref = ProvenanceRef.of("OBSERVED", "despesas_gabinete@2024");

    expect(
      ref.equals(ProvenanceRef.of("OBSERVED", "despesas_gabinete@2024")),
    ).toBe(true);
    expect(
      ref.equals(ProvenanceRef.of("CALCULATED", "despesas_gabinete@2024")),
    ).toBe(false);
    expect(ref.equals(ProvenanceRef.of("OBSERVED", "outro"))).toBe(false);
    expect(ref.equals(null as never)).toBe(false);
  });

  it("toString mostra referência e tipo", () => {
    expect(
      ProvenanceRef.of("OBSERVED", "despesas_gabinete@2024").toString(),
    ).toBe("despesas_gabinete@2024 (OBSERVED)");
  });

  it("serializa tipo e referência", () => {
    expect(
      ProvenanceRef.of("CALCULATED", "gasto_liquido@2024").toJSON(),
    ).toStrictEqual({
      kind: "CALCULATED",
      ref: "gasto_liquido@2024",
    });
  });
});
