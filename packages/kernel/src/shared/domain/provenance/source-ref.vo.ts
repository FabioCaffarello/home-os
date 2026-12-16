import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";

const SITE_SLUG = /^[a-z][a-z0-9-]*$/;
const COLLECTOR_ID = /^[a-z][a-z0-9.-]*$/;

/**
 * Endereço exato de um dado dentro de uma coleta.
 *
 * O `pointer` é o que torna a rastreabilidade **clicável**: da célula na tela
 * até o campo no payload bruto. É JSON Pointer (RFC 6901) — `/dados/0/valor_liquido`.
 *
 * `site` e `collectorId` são strings validadas por formato, não enums: a lista
 * autoritativa de fontes vive no registro de coletores, e `packages/kernel` não
 * conhece fonte nenhuma (ADR-0008). O domínio guarda a referência; quem sabe o
 * que ela significa é a camada de coleta.
 */
export class SourceRef extends ValueObject {
  private constructor(
    readonly site: string,
    readonly collectorId: string,
    readonly snapshotId: string,
    readonly pointer: string,
  ) {
    super();
  }

  static of(props: {
    site: string;
    collectorId: string;
    snapshotId: string;
    pointer: string;
  }): SourceRef {
    const site = props.site.trim();
    const collectorId = props.collectorId.trim();
    const snapshotId = props.snapshotId.trim();
    const pointer = props.pointer.trim();

    if (!SITE_SLUG.test(site)) {
      throw new InvalidArgumentError(
        `Invalid source site: "${props.site}". Expected a lowercase slug.`,
      );
    }

    if (!COLLECTOR_ID.test(collectorId)) {
      throw new InvalidArgumentError(
        `Invalid collector id: "${props.collectorId}". Expected a lowercase dotted id.`,
      );
    }

    if (snapshotId.length === 0) {
      throw new InvalidArgumentError("SourceRef requires a snapshot id");
    }

    assertJsonPointer(pointer);

    return new SourceRef(site, collectorId, snapshotId, pointer);
  }

  /** Segmentos do JSON Pointer, já com os escapes de RFC 6901 desfeitos. */
  segments(): string[] {
    if (this.pointer === "") return [];
    return this.pointer
      .slice(1)
      .split("/")
      .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
  }

  override equals(other: SourceRef): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return (
      this.site === other.site &&
      this.collectorId === other.collectorId &&
      this.snapshotId === other.snapshotId &&
      this.pointer === other.pointer
    );
  }

  override toString(): string {
    return `${this.collectorId}@${this.snapshotId}${this.pointer}`;
  }

  toJSON(): {
    site: string;
    collectorId: string;
    snapshotId: string;
    pointer: string;
  } {
    return {
      site: this.site,
      collectorId: this.collectorId,
      snapshotId: this.snapshotId,
      pointer: this.pointer,
    };
  }
}

/** RFC 6901: string vazia aponta o documento inteiro; o resto começa com `/`. */
function assertJsonPointer(pointer: string): void {
  if (pointer === "") return;

  if (!pointer.startsWith("/")) {
    throw new InvalidArgumentError(
      `Invalid JSON Pointer: "${pointer}". It must be empty or start with "/".`,
    );
  }

  // `~` só é válido em `~0` (til) e `~1` (barra).
  if (/~(?![01])/.test(pointer)) {
    throw new InvalidArgumentError(
      `Invalid JSON Pointer escape in "${pointer}". Use ~0 for "~" and ~1 for "/".`,
    );
  }
}
