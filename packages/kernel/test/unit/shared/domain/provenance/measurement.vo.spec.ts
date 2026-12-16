import { describe, expect, it } from "vitest";

import { InvalidArgumentError } from "../../../../../src/shared/domain/errors/invalid-argument.error";
import { Decimal } from "../../../../../src/shared/domain/value-objects/decimal";
import { Money } from "../../../../../src/shared/domain/value-objects/money.vo";
import { Percentage } from "../../../../../src/shared/domain/value-objects/percentage.vo";
import { Period } from "../../../../../src/shared/domain/value-objects/period.vo";
import { Ratio } from "../../../../../src/shared/domain/value-objects/ratio.vo";
import { Measurement } from "../../../../../src/shared/domain/provenance/measurement.vo";
import { Provenance } from "../../../../../src/shared/domain/provenance/provenance.vo";
import { SourceRef } from "../../../../../src/shared/domain/provenance/source-ref.vo";

const AS_OF = new Date("2026-09-02T12:00:00.000Z");
const FY2024 = Period.fy(2024);

const sourceRef = (pointer = "/dados/0/valorLiquido") =>
  SourceRef.of({
    site: "camara",
    collectorId: "camara.deputados.despesas",
    snapshotId: "snap-1",
    pointer,
  });

const observedMoney = (amount: string, pointer?: string) =>
  Measurement.observed({
    value: Money.of(amount, "BRL"),
    unit: "MONEY",
    sourceRef: sourceRef(pointer),
    asOf: AS_OF,
    period: FY2024,
  });

describe("Measurement", () => {
  describe("construção", () => {
    it("não existe medida sem procedência", () => {
      // O tipo já impede, mas a garantia não pode depender só de compilação:
      // os mappers reconstroem medidas a partir de linhas do banco.
      expect(() =>
        Measurement.of({ value: Money.of(1, "BRL"), unit: "MONEY" } as never),
      ).toThrow(/requires a Provenance/);
    });

    it("recusa procedência que não é uma Provenance", () => {
      expect(() =>
        Measurement.of({
          value: Money.of(1, "BRL"),
          unit: "MONEY",
          provenance: { kind: "OBSERVED" } as never,
        }),
      ).toThrow(InvalidArgumentError);
    });

    it("período é opcional", () => {
      const spot = Measurement.observed({
        value: Money.of("52.40", "BRL"),
        unit: "MONEY",
        sourceRef: sourceRef("/ultimoValor"),
        asOf: AS_OF,
      });

      expect(spot.period).toBeNull();
    });
  });

  describe("coerência entre valor e unidade", () => {
    it.each([
      ["MONEY", () => Money.of(1, "BRL")],
      ["PERCENT", () => Percentage.fromPercent(18)],
      ["RATIO", () => Ratio.of("0.25")],
      ["X_TIMES", () => Ratio.of("12.5")],
      ["COUNT", () => new Decimal(1000)],
      ["YEARS", () => new Decimal(10)],
    ] as const)("%s aceita o tipo correspondente", (unit, build) => {
      expect(() =>
        Measurement.observed({
          value: build(),
          unit,
          sourceRef: sourceRef(),
          asOf: AS_OF,
        }),
      ).not.toThrow();
    });

    it("recusa Ratio declarado como PERCENT", () => {
      // Sem esta guarda, 0,18 seria exibido como 0,18% em vez de 18%.
      expect(() =>
        Measurement.observed({
          value: Ratio.of("0.18"),
          unit: "PERCENT",
          sourceRef: sourceRef(),
          asOf: AS_OF,
        }),
      ).toThrow(/expects a Percentage, received: Ratio/);
    });

    it("recusa Money declarado como COUNT", () => {
      expect(() =>
        Measurement.observed({
          value: Money.of(1, "BRL"),
          unit: "COUNT",
          sourceRef: sourceRef(),
          asOf: AS_OF,
        }),
      ).toThrow(InvalidArgumentError);
    });

    it("a mensagem descreve valor ausente sem quebrar", () => {
      expect(() =>
        Measurement.observed({
          value: null as never,
          unit: "MONEY",
          sourceRef: sourceRef(),
          asOf: AS_OF,
        }),
      ).toThrow(/expects a Money, received: null/);
    });

    it("recusa unidade desconhecida", () => {
      expect(() =>
        Measurement.observed({
          value: Money.of(1, "BRL"),
          unit: "REAIS" as never,
          sourceRef: sourceRef(),
          asOf: AS_OF,
        }),
      ).toThrow(/Unknown unit/);
    });
  });

  describe("cadeia de cálculo", () => {
    it("deriva a partir de medidas observadas", () => {
      const bruto = observedMoney("1000", "/dados/0/valorDocumento");
      const glosa = observedMoney("300", "/dados/0/valorGlosa");

      const liquido = Measurement.calculated({
        value: bruto.value.minus(glosa.value),
        unit: "MONEY",
        formulaId: "gasto_liquido@bruto_menos_glosas",
        inputs: [bruto, glosa],
        asOf: AS_OF,
        period: FY2024,
      });

      expect(liquido.value.toFixed()).toBe("700.00");
      expect(liquido.provenance.kind).toBe("CALCULATED");
      expect(liquido.provenance.inputs).toHaveLength(2);
      expect(liquido.isCalculable()).toBe(true);
    });

    /**
     * O caminho que a invariante do ADR-0006 fecha: uma avaliação qualitativa
     * do LLM não consegue virar entrada de conta. E não é preciso ninguém
     * lembrar de verificar — a construção recusa sozinha.
     */
    it("RECUSA medida interpretada como entrada de cálculo", () => {
      const observed = observedMoney("1000");
      const interpreted = Measurement.of({
        value: Ratio.of("0.9"),
        unit: "RATIO",
        provenance: Provenance.interpreted({
          rationale: "discurso coerente segundo a análise qualitativa",
          authoredBy: "LLM",
          asOf: AS_OF,
        }),
      });

      expect(() =>
        Measurement.calculated({
          value: Money.of(900, "BRL"),
          unit: "MONEY",
          formulaId: "ajuste_por_coerencia",
          inputs: [observed, interpreted],
          asOf: AS_OF,
        }),
      ).toThrow(/only accepts OBSERVED or CALCULATED inputs/);
    });

    it("recusa premissa como entrada de cálculo", () => {
      const assumed = Measurement.assumed({
        value: Percentage.fromPercent(12),
        unit: "PERCENT",
        rationale: "teto de referência escolhido pelo analista",
        authoredBy: "HUMAN",
        asOf: AS_OF,
      });

      expect(() =>
        Measurement.calculated({
          value: Money.of(100, "BRL"),
          unit: "MONEY",
          formulaId: "projecao_de_gasto",
          inputs: [assumed],
          asOf: AS_OF,
        }),
      ).toThrow(InvalidArgumentError);
    });

    it("cadeia de dois níveis permanece calculável", () => {
      const a = observedMoney("1000", "/a");
      const b = observedMoney("300", "/b");

      const first = Measurement.calculated({
        value: a.value.minus(b.value),
        unit: "MONEY",
        formulaId: "gasto_liquido",
        inputs: [a, b],
        asOf: AS_OF,
      });

      const second = Measurement.calculated({
        value: first.value.times(2),
        unit: "MONEY",
        formulaId: "gasto_liquido_dobrado",
        inputs: [first],
        asOf: AS_OF,
      });

      expect(second.provenance.inputs[0]?.kind).toBe("CALCULATED");
    });
  });

  describe("ressalvas de qualidade", () => {
    it("normaliza: sem repetição, em ordem canônica", () => {
      const measurement = observedMoney("100").withFlags(
        "STALE",
        "ESTIMATED",
        "STALE",
      );

      expect(measurement.qualityFlags).toStrictEqual(["ESTIMATED", "STALE"]);
    });

    it("recusa ressalva desconhecida", () => {
      expect(() => observedMoney("100").withFlags("DUVIDOSO" as never)).toThrow(
        /Unknown quality flag/,
      );
    });

    it("ressalvas das entradas contaminam o resultado do cálculo", () => {
      // Um total calculado sobre despesa não recorrente também é não recorrente.
      const tainted = observedMoney("1000", "/a").withFlags("NON_RECURRING");
      const clean = observedMoney("300", "/b");

      const result = Measurement.calculated({
        value: Money.of(700, "BRL"),
        unit: "MONEY",
        formulaId: "gasto_liquido",
        inputs: [tainted, clean],
        asOf: AS_OF,
      });

      expect(result.hasFlag("NON_RECURRING")).toBe(true);
    });

    it("withFlags devolve nova instância", () => {
      const original = observedMoney("100");
      const flagged = original.withFlags("STALE");

      expect(original.qualityFlags).toHaveLength(0);
      expect(flagged).not.toBe(original);
    });
  });

  describe("toProvenanceRef", () => {
    it("**rotula com o endereço na fonte: snapshot mais ponteiro**", () => {
      /*
       * Antes era `${unit}@${period}`, e degradava para `MONEY` quando o
       * período era nulo — o caso de toda medida vinda de uma série temporal.
       * Uma taxa de crescimento sobre seis exercícios exibia seis entradas
       * idênticas, e seis rótulos iguais não são cadeia de procedência: são a
       * aparência de uma.
       */
      const ref = observedMoney("100").toProvenanceRef();

      expect(ref.ref).toContain("snap");
      expect(ref.kind).toBe("OBSERVED");
    });

    it("sem fonte, cai na fórmula que produziu a medida", () => {
      const calculated = Measurement.calculated({
        value: Money.of("100", "BRL"),
        unit: "MONEY",
        formulaId: "gasto_liquido@1",
        inputs: [observedMoney("120")],
        asOf: AS_OF,
      });

      expect(calculated.toProvenanceRef().ref).toBe("gasto_liquido@1");
    });

    it("aceita rótulo explícito", () => {
      const ref = observedMoney("100").toProvenanceRef(
        "despesas_gabinete@2024",
      );

      expect(ref.ref).toBe("despesas_gabinete@2024");
      expect(ref.kind).toBe("OBSERVED");
    });
  });

  describe("igualdade", () => {
    it("mesma medida", () => {
      expect(observedMoney("100").equals(observedMoney("100"))).toBe(true);
    });

    it("distingue valor, unidade, período, procedência e ressalvas", () => {
      const base = observedMoney("100");

      expect(base.equals(observedMoney("101"))).toBe(false);
      expect(base.equals(observedMoney("100", "/outro"))).toBe(false);
      expect(base.equals(base.withFlags("STALE"))).toBe(false);
      expect(base.equals(null as never)).toBe(false);
    });

    it("valor monetário compara numericamente", () => {
      expect(observedMoney("100.00").equals(observedMoney("100"))).toBe(true);
    });
  });

  it("serializa valor, unidade, período e procedência", () => {
    expect(observedMoney("100").toJSON()).toStrictEqual({
      value: { amount: "100", currency: "BRL" },
      unit: "MONEY",
      period: "2024",
      provenance: {
        kind: "OBSERVED",
        authoredBy: "SYSTEM",
        asOf: "2026-09-02T12:00:00.000Z",
        sourceRef: {
          site: "camara",
          collectorId: "camara.deputados.despesas",
          snapshotId: "snap-1",
          pointer: "/dados/0/valorLiquido",
        },
        formulaId: null,
        inputs: [],
        methodologyVersion: null,
        rationale: null,
        recordRef: null,
      },
      qualityFlags: [],
    });
  });

  it("toString resume valor, período, origem e ressalvas", () => {
    expect(observedMoney("100").withFlags("STALE").toString()).toBe(
      "100.00 BRL [2024] (OBSERVED) {STALE}",
    );
  });
});
