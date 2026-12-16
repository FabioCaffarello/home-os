import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Provenance } from "../../../../../src/shared/domain/provenance/provenance.vo";
import { ProvenanceRef } from "../../../../../src/shared/domain/provenance/provenance-ref.vo";
import { SourceRef } from "../../../../../src/shared/domain/provenance/source-ref.vo";

const AS_OF = new Date("2026-09-02T12:00:00.000Z");

const sourceRef = () =>
  SourceRef.of({
    site: "camara",
    collectorId: "camara.deputados.despesas",
    snapshotId: "snap-1",
    pointer: "/dados/0/valorLiquido",
  });

const observedInput = () =>
  ProvenanceRef.of("OBSERVED", "despesas_gabinete@2024");
const calculatedInput = () =>
  ProvenanceRef.of("CALCULATED", "gasto_medio_mensal@2024");
const interpretedInput = () =>
  ProvenanceRef.of("INTERPRETED", "coerencia_do_discurso");
const assumedInput = () => ProvenanceRef.of("ASSUMED", "teto_de_referencia");
const declaredInput = () => ProvenanceRef.of("DECLARED", "reg-42#presenca");

describe("Provenance OBSERVED", () => {
  it("aceita fonte e autor SYSTEM", () => {
    const provenance = Provenance.observed({
      sourceRef: sourceRef(),
      asOf: AS_OF,
    });

    expect(provenance.kind).toBe("OBSERVED");
    expect(provenance.authoredBy).toBe("SYSTEM");
    expect(provenance.isCalculable()).toBe(true);
  });

  it("exige sourceRef", () => {
    expect(() =>
      Provenance.of({ kind: "OBSERVED", authoredBy: "SYSTEM", asOf: AS_OF }),
    ).toThrow(/requires a sourceRef/);
  });

  it.each(["LLM", "HUMAN"] as const)("recusa autor %s", (authoredBy) => {
    expect(() =>
      Provenance.of({
        kind: "OBSERVED",
        authoredBy,
        asOf: AS_OF,
        sourceRef: sourceRef(),
      }),
    ).toThrow(/must be authored by SYSTEM/);
  });

  it("recusa fórmula ou entradas: veio direto da fonte", () => {
    expect(() =>
      Provenance.of({
        kind: "OBSERVED",
        authoredBy: "SYSTEM",
        asOf: AS_OF,
        sourceRef: sourceRef(),
        formulaId: "algo",
      }),
    ).toThrow(/must not carry a formula or inputs/);
  });
});

describe("Provenance DECLARED", () => {
  const declared = (overrides: Record<string, unknown> = {}) =>
    Provenance.of({
      kind: "DECLARED",
      authoredBy: "HUMAN",
      asOf: AS_OF,
      recordRef: "reg-42#presenca",
      rationale: "presença na audiência pública de 2026-03-04",
      ...overrides,
    });

  it("aceita endereço de registro, autor HUMAN e razão", () => {
    const provenance = declared();

    expect(provenance.kind).toBe("DECLARED");
    expect(provenance.authoredBy).toBe("HUMAN");
    expect(provenance.recordRef).toBe("reg-42#presenca");
  });

  /**
   * ⚠️ A única admissão desde o ADR-0006.
   *
   * Sem ela, o que uma pessoa registrou ter testemunhado não poderia alimentar
   * nenhuma conta — e com isso cairia todo número derivado do registro. A
   * alternativa (`ASSUMED`) não é conservadora, é inviável.
   */
  it("**pode** alimentar um cálculo — é fato, não premissa", () => {
    expect(declared().isCalculable()).toBe(true);

    const derived = Provenance.calculated({
      formulaId: "taxa_de_presenca@presencas_sobre_sessoes",
      inputs: [declaredInput(), observedInput()],
      asOf: AS_OF,
    });

    expect(derived.inputs).toHaveLength(2);
  });

  it("sem `recordRef` é recusado: um fato declarado sem registro não é auditável", () => {
    expect(() => declared({ recordRef: null })).toThrow(InvalidArgumentError);
    expect(() => declared({ recordRef: "   " })).toThrow(/recordRef/);
  });

  it("sem razão é recusado", () => {
    expect(() => declared({ rationale: null })).toThrow(/rationale/);
  });

  /**
   * ⚠️ O modelo não assina fato, e o sistema tampouco.
   *
   * Um `DECLARED` por `LLM` seria exatamente o que o validador anti-fabricação
   * existe para impedir, entrando pela porta da procedência; por `SYSTEM` seria
   * uma observação sem fonte.
   */
  it.each(["LLM", "SYSTEM"] as const)(
    "autor %s é recusado — só HUMAN declara",
    (author) => {
      expect(() => declared({ authoredBy: author })).toThrow(
        /authored by HUMAN/,
      );
    },
  );

  it("não carrega `sourceRef`: um snapshotId que não é snapshot leva a lugar nenhum", () => {
    expect(() => declared({ sourceRef: sourceRef() })).toThrow(/sourceRef/);
  });

  it("não carrega fórmula nem insumos: é testemunhado, não derivado", () => {
    expect(() => declared({ formulaId: "x" })).toThrow(/formula or inputs/);
    expect(() => declared({ inputs: [observedInput()] })).toThrow(
      /formula or inputs/,
    );
  });

  it("a fábrica fixa o autor em HUMAN", () => {
    const provenance = Provenance.declared({
      recordRef: "reg-42#data",
      rationale: "data do registro",
      asOf: AS_OF,
    });

    expect(provenance.authoredBy).toBe("HUMAN");
    expect(provenance.toString()).toBe("DECLARED at reg-42#data");
  });
});

describe("Provenance CALCULATED", () => {
  it("aceita fórmula e entradas calculáveis", () => {
    const provenance = Provenance.calculated({
      formulaId: "gasto_liquido@bruto_menos_glosas",
      inputs: [observedInput(), calculatedInput()],
      asOf: AS_OF,
    });

    expect(provenance.kind).toBe("CALCULATED");
    expect(provenance.inputs).toHaveLength(2);
    expect(provenance.isCalculable()).toBe(true);
  });

  /**
   * A invariante que sustenta o sistema inteiro: um juízo qualitativo não pode
   * contaminar uma conta. Sem esta regra, o ADR-0006 seria só um documento.
   */
  it("RECUSA entrada INTERPRETED", () => {
    expect(() =>
      Provenance.calculated({
        formulaId: "gasto_medio_mensal",
        inputs: [observedInput(), interpretedInput()],
        asOf: AS_OF,
      }),
    ).toThrow(InvalidArgumentError);
  });

  it("recusa entrada ASSUMED", () => {
    expect(() =>
      Provenance.calculated({
        formulaId: "projecao_de_gasto",
        inputs: [assumedInput()],
        asOf: AS_OF,
      }),
    ).toThrow(/only accepts OBSERVED or CALCULATED inputs/);
  });

  it("a mensagem nomeia a entrada rejeitada", () => {
    expect(() =>
      Provenance.calculated({
        formulaId: "gasto_medio_mensal",
        inputs: [interpretedInput()],
        asOf: AS_OF,
      }),
    ).toThrow(/coerencia_do_discurso \(INTERPRETED\)/);
  });

  it("exige fórmula", () => {
    expect(() =>
      Provenance.of({
        kind: "CALCULATED",
        authoredBy: "SYSTEM",
        asOf: AS_OF,
        inputs: [observedInput()],
      }),
    ).toThrow(/requires a formulaId/);
  });

  it("exige ao menos uma entrada", () => {
    expect(() =>
      Provenance.calculated({
        formulaId: "gasto_medio_mensal",
        inputs: [],
        asOf: AS_OF,
      }),
    ).toThrow(/requires at least one input/);
  });

  it("recusa sourceRef: é derivado, não observado", () => {
    expect(() =>
      Provenance.of({
        kind: "CALCULATED",
        authoredBy: "SYSTEM",
        asOf: AS_OF,
        formulaId: "gasto_medio_mensal",
        inputs: [observedInput()],
        sourceRef: sourceRef(),
      }),
    ).toThrow(/must not carry a sourceRef/);
  });
});

describe("Provenance ASSUMED e INTERPRETED", () => {
  it("ASSUMED exige justificativa", () => {
    expect(() =>
      Provenance.assumed({ rationale: "  ", authoredBy: "HUMAN", asOf: AS_OF }),
    ).toThrow(/requires a rationale/);
  });

  it("ASSUMED aceita autoria do sistema — é um default da regra versionada", () => {
    const provenance = Provenance.assumed({
      rationale: "teto de referência padrão da v1.0.0",
      authoredBy: "SYSTEM",
      asOf: AS_OF,
      methodologyVersion: "1.0.0",
    });

    expect(provenance.methodologyVersion).toBe("1.0.0");
  });

  it("INTERPRETED recusa autoria do sistema: o sistema não interpreta", () => {
    expect(() =>
      Provenance.of({
        kind: "INTERPRETED",
        authoredBy: "SYSTEM",
        asOf: AS_OF,
        rationale: "discurso coerente",
      }),
    ).toThrow(/the system does not interpret/);
  });

  it("nem ASSUMED nem INTERPRETED podem ser calculáveis", () => {
    expect(
      Provenance.assumed({
        rationale: "x",
        authoredBy: "HUMAN",
        asOf: AS_OF,
      }).isCalculable(),
    ).toBe(false);
    expect(
      Provenance.interpreted({
        rationale: "x",
        authoredBy: "LLM",
        asOf: AS_OF,
      }).isCalculable(),
    ).toBe(false);
  });

  it("recusa sourceRef, apontando o caminho correto", () => {
    expect(() =>
      Provenance.of({
        kind: "ASSUMED",
        authoredBy: "HUMAN",
        asOf: AS_OF,
        rationale: "x",
        sourceRef: sourceRef(),
      }),
    ).toThrow(/is CALCULATED, with a formulaId naming the assumption/);
  });
});

describe("Provenance — regras gerais", () => {
  it("recusa tipo desconhecido", () => {
    expect(() =>
      Provenance.of({
        kind: "GUESSED" as never,
        authoredBy: "HUMAN",
        asOf: AS_OF,
      }),
    ).toThrow(/Unknown provenance kind/);
  });

  it("recusa autor desconhecido", () => {
    expect(() =>
      Provenance.of({
        kind: "ASSUMED",
        authoredBy: "ORACLE" as never,
        asOf: AS_OF,
        rationale: "x",
      }),
    ).toThrow(/Unknown author/);
  });

  it("exige asOf válido — nunca há default", () => {
    // Um `new Date()` escondido tornaria toda saída dos motores irreprodutível.
    expect(() =>
      Provenance.observed({
        sourceRef: sourceRef(),
        asOf: new Date("inválida"),
      }),
    ).toThrow(/requires a valid asOf date/);
  });

  it("copia asOf: mutar a data de fora não altera a procedência", () => {
    const asOf = new Date(AS_OF.getTime());
    const provenance = Provenance.observed({ sourceRef: sourceRef(), asOf });

    asOf.setUTCFullYear(1999);

    expect(provenance.asOf.toISOString()).toBe(AS_OF.toISOString());
  });

  it("congela as entradas", () => {
    const inputs = [observedInput()];
    const provenance = Provenance.calculated({
      formulaId: "gasto_medio_mensal",
      inputs,
      asOf: AS_OF,
    });

    inputs.push(interpretedInput());

    expect(provenance.inputs).toHaveLength(1);
    expect(Object.isFrozen(provenance.inputs)).toBe(true);
  });

  describe("igualdade", () => {
    it("mesma procedência", () => {
      const a = Provenance.observed({ sourceRef: sourceRef(), asOf: AS_OF });
      const b = Provenance.observed({
        sourceRef: sourceRef(),
        asOf: new Date(AS_OF),
      });

      expect(a.equals(b)).toBe(true);
    });

    it("distingue por fonte, data, fórmula e entradas", () => {
      const base = Provenance.calculated({
        formulaId: "gasto_medio_mensal",
        inputs: [observedInput()],
        asOf: AS_OF,
      });

      expect(
        base.equals(
          Provenance.calculated({
            formulaId: "roic",
            inputs: [observedInput()],
            asOf: AS_OF,
          }),
        ),
      ).toBe(false);

      expect(
        base.equals(
          Provenance.calculated({
            formulaId: "gasto_medio_mensal",
            inputs: [observedInput(), calculatedInput()],
            asOf: AS_OF,
          }),
        ),
      ).toBe(false);

      expect(
        base.equals(
          Provenance.observed({ sourceRef: sourceRef(), asOf: AS_OF }),
        ),
      ).toBe(false);

      expect(base.equals(null as never)).toBe(false);
    });

    it("distingue presença e ausência de fonte nos dois sentidos", () => {
      const withSource = Provenance.observed({
        sourceRef: sourceRef(),
        asOf: AS_OF,
      });
      const withoutSource = Provenance.assumed({
        rationale: "x",
        authoredBy: "HUMAN",
        asOf: AS_OF,
      });

      expect(withSource.equals(withoutSource)).toBe(false);
      expect(withoutSource.equals(withSource)).toBe(false);
    });
  });

  it("serializa a cadeia inteira", () => {
    const provenance = Provenance.calculated({
      formulaId: "gasto_liquido@bruto_menos_glosas",
      inputs: [observedInput()],
      asOf: AS_OF,
      methodologyVersion: "1.0.0",
    });

    expect(provenance.toJSON()).toStrictEqual({
      kind: "CALCULATED",
      authoredBy: "SYSTEM",
      asOf: "2026-09-02T12:00:00.000Z",
      sourceRef: null,
      formulaId: "gasto_liquido@bruto_menos_glosas",
      inputs: [{ kind: "OBSERVED", ref: "despesas_gabinete@2024" }],
      methodologyVersion: "1.0.0",
      rationale: null,
      recordRef: null,
    });
  });

  it("toString descreve a origem", () => {
    expect(
      Provenance.observed({ sourceRef: sourceRef(), asOf: AS_OF }).toString(),
    ).toContain("OBSERVED via camara.deputados.despesas@snap-1");
    expect(
      Provenance.calculated({
        formulaId: "gasto_medio_mensal",
        inputs: [observedInput()],
        asOf: AS_OF,
      }).toString(),
    ).toBe("CALCULATED by gasto_medio_mensal from 1 input(s)");
    expect(
      Provenance.interpreted({
        rationale: "x",
        authoredBy: "LLM",
        asOf: AS_OF,
      }).toString(),
    ).toBe("INTERPRETED by LLM");
  });
});
