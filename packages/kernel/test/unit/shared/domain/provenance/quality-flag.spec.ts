import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import {
  normaliseQualityFlags,
  QUALITY_FLAGS,
} from "../../../../../src/shared/domain/provenance/quality-flag";

describe("normaliseQualityFlags", () => {
  it("remove repetições", () => {
    expect(normaliseQualityFlags(["STALE", "STALE"])).toStrictEqual(["STALE"]);
  });

  it("ordena de forma canônica, independente da entrada", () => {
    // Duas listas com o mesmo conteúdo precisam ser idênticas, senão a
    // igualdade entre medidas passa a depender da ordem de inserção.
    expect(normaliseQualityFlags(["STALE", "ESTIMATED"])).toStrictEqual(
      normaliseQualityFlags(["ESTIMATED", "STALE"]),
    );
  });

  it("preserva a ordem declarada em QUALITY_FLAGS", () => {
    expect(
      normaliseQualityFlags(["STALE", "NON_RECURRING", "ESTIMATED"]),
    ).toStrictEqual(["ESTIMATED", "NON_RECURRING", "STALE"]);
  });

  it("lista vazia continua vazia", () => {
    expect(normaliseQualityFlags([])).toStrictEqual([]);
  });

  it.each(QUALITY_FLAGS)("aceita %s", (flag) => {
    expect(normaliseQualityFlags([flag])).toStrictEqual([flag]);
  });

  it("recusa ressalva desconhecida", () => {
    expect(() => normaliseQualityFlags(["DUVIDOSO" as never])).toThrow(
      InvalidArgumentError,
    );
  });

  it("devolve lista congelada", () => {
    expect(Object.isFrozen(normaliseQualityFlags(["STALE"]))).toBe(true);
  });
});
