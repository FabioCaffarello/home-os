import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";
import type { Period } from "../value-objects/period.vo";
import { Provenance } from "./provenance.vo";
import { ProvenanceRef } from "./provenance-ref.vo";
import { normaliseQualityFlags, type QualityFlag } from "./quality-flag";
import type { SourceRef } from "./source-ref.vo";
import {
  assertValueMatchesUnit,
  type MeasurementValue,
  type Unit,
} from "./unit";

export interface MeasurementProps<T extends MeasurementValue> {
  value: T;
  unit: Unit;
  provenance: Provenance;
  period?: Period | null;
  qualityFlags?: readonly QualityFlag[];
}

/**
 * Um número com endereço.
 *
 * Toda grandeza que entra numa conclusão do sistema é uma `Measurement`. Não
 * existe construtor que aceite procedência opcional — **um número sem
 * procedência não é representável** (ADR-0006).
 *
 * Genérico sobre o tipo do valor para que `Money`, `Percentage`, `Ratio` e
 * `Decimal` mantenham suas próprias regras; `unit` diz a dimensão, e o
 * construtor verifica que as duas coisas combinam.
 */
export class Measurement<
  T extends MeasurementValue = MeasurementValue,
> extends ValueObject {
  readonly value: T;
  readonly unit: Unit;
  readonly provenance: Provenance;
  readonly period: Period | null;
  readonly qualityFlags: readonly QualityFlag[];

  private constructor(props: Required<MeasurementProps<T>>) {
    super();
    this.value = props.value;
    this.unit = props.unit;
    this.provenance = props.provenance;
    this.period = props.period;
    this.qualityFlags = props.qualityFlags;
  }

  static of<T extends MeasurementValue>(
    props: MeasurementProps<T>,
  ): Measurement<T> {
    // O tipo já impede omitir a procedência, mas a garantia do ADR-0006 não
    // pode depender só de compilação: mappers reconstroem medidas a partir de
    // linhas do banco, onde o compilador não alcança.
    if (!(props.provenance instanceof Provenance)) {
      throw new InvalidArgumentError(
        "Measurement requires a Provenance: a number without a stated origin is not representable",
      );
    }

    assertValueMatchesUnit(props.value, props.unit);

    return new Measurement<T>({
      value: props.value,
      unit: props.unit,
      provenance: props.provenance,
      period: props.period ?? null,
      qualityFlags: normaliseQualityFlags(props.qualityFlags ?? []),
    });
  }

  /** Valor lido direto de um payload coletado. */
  static observed<T extends MeasurementValue>(props: {
    value: T;
    unit: Unit;
    sourceRef: SourceRef;
    asOf: Date;
    period?: Period | null;
    qualityFlags?: readonly QualityFlag[];
  }): Measurement<T> {
    return Measurement.of({
      ...props,
      provenance: Provenance.observed({
        sourceRef: props.sourceRef,
        asOf: props.asOf,
      }),
    });
  }

  /**
   * Valor derivado por fórmula.
   *
   * As entradas são as próprias medidas usadas no cálculo — é assim que a
   * recusa a entrada `INTERPRETED` acontece sozinha, sem ninguém precisar
   * lembrar de verificar.
   */
  static calculated<T extends MeasurementValue>(props: {
    value: T;
    unit: Unit;
    formulaId: string;
    inputs: readonly Measurement[];
    asOf: Date;
    period?: Period | null;
    methodologyVersion?: string | null;
    qualityFlags?: readonly QualityFlag[];
  }): Measurement<T> {
    return Measurement.of({
      ...props,
      provenance: Provenance.calculated({
        formulaId: props.formulaId,
        inputs: props.inputs.map((input) => input.toProvenanceRef()),
        asOf: props.asOf,
        methodologyVersion: props.methodologyVersion ?? null,
      }),
      // Ressalvas das entradas contaminam o resultado: um total calculado sobre
      // uma despesa não recorrente também é não recorrente.
      qualityFlags: [
        ...(props.qualityFlags ?? []),
        ...props.inputs.flatMap((input) => input.qualityFlags),
      ],
    });
  }

  /** Premissa explícita — de um humano, de uma regra versionada ou proposta pelo LLM. */
  static assumed<T extends MeasurementValue>(props: {
    value: T;
    unit: Unit;
    rationale: string;
    authoredBy: "SYSTEM" | "LLM" | "HUMAN";
    asOf: Date;
    period?: Period | null;
    methodologyVersion?: string | null;
  }): Measurement<T> {
    return Measurement.of({
      ...props,
      provenance: Provenance.assumed({
        rationale: props.rationale,
        authoredBy: props.authoredBy,
        asOf: props.asOf,
        methodologyVersion: props.methodologyVersion ?? null,
      }),
    });
  }

  /**
   * Referência para uso como entrada de um cálculo.
   *
   * **O rótulo padrão é o endereço da medida na fonte**, e não a unidade dela.
   *
   * A versão anterior devolvia `${unit}@${period}` e degradava para `MONEY`
   * quando o período era nulo — que é o caso de toda medida vinda de uma
   * série temporal, onde a chave do período mora no ponto e não na medida. No
   * projeto de origem o efeito apareceu na primeira tela: uma taxa de
   * crescimento sobre seis exercícios exibia seis entradas idênticas,
   * `MONEY (OBSERVED)`, seis vezes.
   *
   * Seis rótulos iguais não são cadeia de procedência: são a aparência de uma.
   * A regra "nenhum número sem procedência" promete rastrear até o payload
   * bruto, e quem carrega esse endereço é o `SourceRef` — snapshot mais JSON
   * Pointer, que é exatamente o par que identifica o valor lido.
   *
   * A ordem de preferência é a da especificidade: endereço na fonte, fórmula
   * que produziu, e por último unidade com período — este só sobra para medida
   * `ASSUMED`, que não tem nem uma nem outra.
   */
  toProvenanceRef(ref?: string): ProvenanceRef {
    return ProvenanceRef.of(this.provenance.kind, ref ?? this.defaultRef());
  }

  private defaultRef(): string {
    const source = this.provenance.sourceRef;

    if (source !== null) return `${source.snapshotId}${source.pointer}`;
    if (this.provenance.formulaId !== null) return this.provenance.formulaId;

    return `${this.unit}${this.period ? `@${this.period.key}` : ""}`;
  }

  hasFlag(flag: QualityFlag): boolean {
    return this.qualityFlags.includes(flag);
  }

  withFlags(...flags: readonly QualityFlag[]): Measurement<T> {
    return Measurement.of({
      value: this.value,
      unit: this.unit,
      provenance: this.provenance,
      period: this.period,
      qualityFlags: [...this.qualityFlags, ...flags],
    });
  }

  /** Pode alimentar um cálculo? Delegado à procedência. */
  isCalculable(): boolean {
    return this.provenance.isCalculable();
  }

  override equals(other: Measurement<T>): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;

    return (
      this.unit === other.unit &&
      this.value.equals(other.value as never) &&
      this.provenance.equals(other.provenance) &&
      (this.period === null
        ? other.period === null
        : other.period !== null && this.period.equals(other.period)) &&
      this.qualityFlags.length === other.qualityFlags.length &&
      this.qualityFlags.every(
        (flag, index) => flag === other.qualityFlags[index],
      )
    );
  }

  override toString(): string {
    const period = this.period ? ` [${this.period.key}]` : "";
    const flags =
      this.qualityFlags.length > 0 ? ` {${this.qualityFlags.join(",")}}` : "";
    return `${this.value.toString()}${period} (${this.provenance.kind})${flags}`;
  }

  toJSON(): {
    value: unknown;
    unit: Unit;
    period: string | null;
    provenance: ReturnType<Provenance["toJSON"]>;
    qualityFlags: readonly QualityFlag[];
  } {
    return {
      value: this.value.toJSON(),
      unit: this.unit,
      period: this.period?.key ?? null,
      provenance: this.provenance.toJSON(),
      qualityFlags: this.qualityFlags,
    };
  }
}
