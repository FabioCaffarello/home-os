import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";
import { PROVENANCE_KINDS, type ProvenanceKind } from "./provenance-kind";

/**
 * Referência a um valor que serviu de entrada para um cálculo.
 *
 * Carrega o `kind` de propósito: é por ele que o construtor de uma procedência
 * `CALCULATED` recusa entrada `INTERPRETED`. Sem o tipo aqui, a invariante
 * central do ADR-0006 não teria como ser verificada.
 *
 * `ref` é o identificador legível do valor — `despesas_gabinete@2024` no momento
 * da normalização, ou o id do fato depois de persistido.
 */
export class ProvenanceRef extends ValueObject {
  private constructor(
    readonly kind: ProvenanceKind,
    readonly ref: string,
  ) {
    super();
  }

  static of(kind: ProvenanceKind, ref: string): ProvenanceRef {
    if (!(PROVENANCE_KINDS as readonly string[]).includes(kind)) {
      throw new InvalidArgumentError(
        `Unknown provenance kind: ${kind}. Expected: ${PROVENANCE_KINDS.join(", ")}.`,
      );
    }

    const trimmed = ref.trim();
    if (trimmed.length === 0) {
      throw new InvalidArgumentError("ProvenanceRef requires a reference");
    }

    return new ProvenanceRef(kind, trimmed);
  }

  override equals(other: ProvenanceRef): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return this.kind === other.kind && this.ref === other.ref;
  }

  override toString(): string {
    return `${this.ref} (${this.kind})`;
  }

  toJSON(): { kind: ProvenanceKind; ref: string } {
    return { kind: this.kind, ref: this.ref };
  }
}
