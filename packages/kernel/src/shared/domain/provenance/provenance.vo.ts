import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";
import {
  type Author,
  AUTHORS,
  CALCULABLE_KINDS,
  PROVENANCE_KINDS,
  type ProvenanceKind,
} from "./provenance-kind";
import type { ProvenanceRef } from "./provenance-ref.vo";
import type { SourceRef } from "./source-ref.vo";

export interface ProvenanceProps {
  kind: ProvenanceKind;
  authoredBy: Author;
  asOf: Date;
  sourceRef?: SourceRef | null;
  formulaId?: string | null;
  inputs?: readonly ProvenanceRef[];
  methodologyVersion?: string | null;
  rationale?: string | null;
  /**
   * O registro que guarda o fato declarado. Obrigatório em `DECLARED`.
   *
   * É o endereço de um `DECLARED` — o que o `sourceRef` é para um `OBSERVED` —,
   * e a diferença entre os dois é de natureza: um aponta para um payload que se
   * pode reabrir, o outro para a linha em que alguém assinou.
   */
  recordRef?: string | null;
}

/**
 * De onde um valor veio, verificado na construção.
 *
 * Este é o objeto mais importante do sistema. As regras abaixo transformam
 * "nenhum número sem procedência" de frase do plano em propriedade do tipo —
 * ver ADR-0006. Elas são reproduzidas como `CHECK` no SQLite, para que a
 * invariante sobreviva mesmo a uma escrita que contorne o domínio.
 *
 * | kind         | exige                                        | proíbe            |
 * |--------------|----------------------------------------------|-------------------|
 * | `OBSERVED`   | `sourceRef`, `authoredBy: SYSTEM`            | fórmula, entradas |
 * | `CALCULATED` | `formulaId`, ≥1 entrada, todas calculáveis   | `sourceRef`       |
 * | `ASSUMED`    | `rationale`                                  | `sourceRef`       |
 * | `INTERPRETED`| `rationale`, autor `LLM` ou `HUMAN`          | `sourceRef`       |
 *
 * `asOf` é obrigatório e nunca tem default: os motores são puros, e um
 * `new Date()` escondido aqui tornaria toda saída irreprodutível.
 */
export class Provenance extends ValueObject {
  readonly kind: ProvenanceKind;
  readonly authoredBy: Author;
  readonly asOf: Date;
  readonly sourceRef: SourceRef | null;
  readonly formulaId: string | null;
  readonly inputs: readonly ProvenanceRef[];
  readonly methodologyVersion: string | null;
  readonly rationale: string | null;
  readonly recordRef: string | null;

  private constructor(props: Required<ProvenanceProps>) {
    super();
    this.kind = props.kind;
    this.authoredBy = props.authoredBy;
    this.asOf = new Date(props.asOf.getTime());
    this.sourceRef = props.sourceRef;
    this.formulaId = props.formulaId;
    this.inputs = Object.freeze([...props.inputs]);
    this.methodologyVersion = props.methodologyVersion;
    this.rationale = props.rationale;
    this.recordRef = props.recordRef;
  }

  static of(props: ProvenanceProps): Provenance {
    const normalised = normalise(props);
    assertKind(normalised.kind);
    assertAuthor(normalised.authoredBy);
    assertDate(normalised.asOf);

    switch (normalised.kind) {
      case "OBSERVED":
        assertObserved(normalised);
        break;
      case "DECLARED":
        assertDeclared(normalised);
        break;
      case "CALCULATED":
        assertCalculated(normalised);
        break;
      case "ASSUMED":
      case "INTERPRETED":
        assertJudgement(normalised);
        break;
    }

    return new Provenance(normalised);
  }

  static observed(props: {
    sourceRef: SourceRef;
    asOf: Date;
    methodologyVersion?: string | null;
  }): Provenance {
    return Provenance.of({ ...props, kind: "OBSERVED", authoredBy: "SYSTEM" });
  }

  static calculated(props: {
    formulaId: string;
    inputs: readonly ProvenanceRef[];
    asOf: Date;
    methodologyVersion?: string | null;
  }): Provenance {
    return Provenance.of({
      ...props,
      kind: "CALCULATED",
      authoredBy: "SYSTEM",
    });
  }

  /**
   * Um fato que uma pessoa testemunhou e assina.
   *
   * `authoredBy` é fixo em `HUMAN` e não é parâmetro: um fato declarado por
   * `SYSTEM` seria uma observação sem fonte, e por `LLM` seria exatamente o que
   * o validador anti-fabricação existe para impedir. A fábrica fecha a porta
   * antes de a validação precisar recusá-la.
   */
  static declared(props: {
    recordRef: string;
    rationale: string;
    asOf: Date;
    methodologyVersion?: string | null;
  }): Provenance {
    return Provenance.of({ ...props, kind: "DECLARED", authoredBy: "HUMAN" });
  }

  static assumed(props: {
    rationale: string;
    authoredBy: Author;
    asOf: Date;
    methodologyVersion?: string | null;
  }): Provenance {
    return Provenance.of({ ...props, kind: "ASSUMED" });
  }

  static interpreted(props: {
    rationale: string;
    authoredBy: Extract<Author, "LLM" | "HUMAN">;
    asOf: Date;
    methodologyVersion?: string | null;
  }): Provenance {
    return Provenance.of({ ...props, kind: "INTERPRETED" });
  }

  /** Pode servir de entrada para um cálculo? */
  isCalculable(): boolean {
    return CALCULABLE_KINDS.includes(this.kind);
  }

  override equals(other: Provenance): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;

    return (
      this.kind === other.kind &&
      this.authoredBy === other.authoredBy &&
      this.asOf.getTime() === other.asOf.getTime() &&
      this.formulaId === other.formulaId &&
      this.methodologyVersion === other.methodologyVersion &&
      this.rationale === other.rationale &&
      this.recordRef === other.recordRef &&
      (this.sourceRef === null
        ? other.sourceRef === null
        : other.sourceRef !== null && this.sourceRef.equals(other.sourceRef)) &&
      this.inputs.length === other.inputs.length &&
      this.inputs.every((input, index) => {
        const otherInput = other.inputs[index];
        return otherInput !== undefined && input.equals(otherInput);
      })
    );
  }

  override toString(): string {
    if (this.kind === "OBSERVED")
      return `OBSERVED via ${this.sourceRef?.toString()}`;
    if (this.kind === "DECLARED") return `DECLARED at ${this.recordRef}`;
    if (this.kind === "CALCULATED") {
      return `CALCULATED by ${this.formulaId} from ${this.inputs.length} input(s)`;
    }
    return `${this.kind} by ${this.authoredBy}`;
  }

  toJSON(): {
    kind: ProvenanceKind;
    authoredBy: Author;
    asOf: string;
    sourceRef: ReturnType<SourceRef["toJSON"]> | null;
    formulaId: string | null;
    inputs: ReturnType<ProvenanceRef["toJSON"]>[];
    methodologyVersion: string | null;
    rationale: string | null;
    recordRef: string | null;
  } {
    return {
      kind: this.kind,
      authoredBy: this.authoredBy,
      asOf: this.asOf.toISOString(),
      sourceRef: this.sourceRef?.toJSON() ?? null,
      formulaId: this.formulaId,
      inputs: this.inputs.map((input) => input.toJSON()),
      methodologyVersion: this.methodologyVersion,
      rationale: this.rationale,
      recordRef: this.recordRef,
    };
  }
}

function normalise(props: ProvenanceProps): Required<ProvenanceProps> {
  return {
    kind: props.kind,
    authoredBy: props.authoredBy,
    asOf: props.asOf,
    sourceRef: props.sourceRef ?? null,
    formulaId: props.formulaId?.trim() ?? null,
    inputs: props.inputs ?? [],
    methodologyVersion: props.methodologyVersion ?? null,
    rationale: props.rationale?.trim() ?? null,
    recordRef: props.recordRef?.trim() ?? null,
  };
}

function assertKind(kind: ProvenanceKind): void {
  if (!(PROVENANCE_KINDS as readonly string[]).includes(kind)) {
    throw new InvalidArgumentError(
      `Unknown provenance kind: ${kind}. Expected: ${PROVENANCE_KINDS.join(", ")}.`,
    );
  }
}

function assertAuthor(author: Author): void {
  if (!(AUTHORS as readonly string[]).includes(author)) {
    throw new InvalidArgumentError(
      `Unknown author: ${author}. Expected: ${AUTHORS.join(", ")}.`,
    );
  }
}

function assertDate(asOf: Date): void {
  if (!(asOf instanceof Date) || Number.isNaN(asOf.getTime())) {
    throw new InvalidArgumentError(`Provenance requires a valid asOf date`);
  }
}

function assertObserved(props: Required<ProvenanceProps>): void {
  if (props.sourceRef === null) {
    throw new InvalidArgumentError("OBSERVED provenance requires a sourceRef");
  }
  if (props.authoredBy !== "SYSTEM") {
    throw new InvalidArgumentError(
      `OBSERVED provenance must be authored by SYSTEM, received: ${props.authoredBy}`,
    );
  }
  if (props.formulaId !== null || props.inputs.length > 0) {
    throw new InvalidArgumentError(
      "OBSERVED provenance must not carry a formula or inputs: it came straight from a source",
    );
  }
}

function assertCalculated(props: Required<ProvenanceProps>): void {
  if (props.formulaId === null || props.formulaId.length === 0) {
    throw new InvalidArgumentError(
      "CALCULATED provenance requires a formulaId",
    );
  }
  if (props.inputs.length === 0) {
    throw new InvalidArgumentError(
      "CALCULATED provenance requires at least one input",
    );
  }
  if (props.sourceRef !== null) {
    throw new InvalidArgumentError(
      "CALCULATED provenance must not carry a sourceRef: it is derived, not observed",
    );
  }

  // A regra que sustenta o sistema inteiro.
  const tainted = props.inputs.filter(
    (input) => !CALCULABLE_KINDS.includes(input.kind),
  );
  if (tainted.length > 0) {
    throw new InvalidArgumentError(
      "CALCULATED provenance only accepts OBSERVED or CALCULATED inputs. " +
        `Rejected: ${tainted.map((input) => input.toString()).join(", ")}.`,
    );
  }
}

/**
 * ⚠️ A origem que **nada verifica**, e as quatro exigências que a seguram.
 *
 * Um `OBSERVED` tem snapshot e JSON Pointer; um `CALCULATED` tem fórmula e
 * insumos; um `DECLARED` tem a palavra de quem registrou. O que o mantém
 * honesto é a **reconciliação** contra uma fonte externa sempre que ela existir
 * — e é essa conferência possível que lhe dá o direito de alimentar um cálculo,
 * em vez de ficar parado como premissa.
 *
 * O que se pode exigir aqui é que a declaração tenha **endereço** e **autor**:
 * sem `recordRef` não há para onde clicar, e sem `HUMAN` não há quem assine.
 */
function assertDeclared(props: Required<ProvenanceProps>): void {
  if (props.recordRef === null || props.recordRef.length === 0) {
    throw new InvalidArgumentError(
      "DECLARED provenance requires a recordRef: a declared fact without an entry to point at is not auditable",
    );
  }
  if (props.authoredBy !== "HUMAN") {
    throw new InvalidArgumentError(
      `DECLARED provenance must be authored by HUMAN, received: ${props.authoredBy}. ` +
        "A fact the system observed is OBSERVED; a fact a model asserts is not a fact.",
    );
  }
  if (props.rationale === null || props.rationale.length === 0) {
    throw new InvalidArgumentError("DECLARED provenance requires a rationale");
  }
  if (props.sourceRef !== null) {
    throw new InvalidArgumentError(
      "DECLARED provenance must not carry a sourceRef: it did not come from a source. " +
        "A snapshotId that is not a snapshot makes the traceability link lead nowhere.",
    );
  }
  if (props.formulaId !== null || props.inputs.length > 0) {
    throw new InvalidArgumentError(
      "DECLARED provenance must not carry a formula or inputs: it is witnessed, not derived",
    );
  }
}

function assertJudgement(props: Required<ProvenanceProps>): void {
  if (props.rationale === null || props.rationale.length === 0) {
    throw new InvalidArgumentError(
      `${props.kind} provenance requires a rationale: a judgement without a stated reason is not auditable`,
    );
  }
  if (props.sourceRef !== null) {
    throw new InvalidArgumentError(
      `${props.kind} provenance must not carry a sourceRef. ` +
        "A value derived from an observation is CALCULATED, with a formulaId naming the assumption.",
    );
  }
  if (props.kind === "INTERPRETED" && props.authoredBy === "SYSTEM") {
    throw new InvalidArgumentError(
      "INTERPRETED provenance must be authored by LLM or HUMAN: the system does not interpret",
    );
  }
}
