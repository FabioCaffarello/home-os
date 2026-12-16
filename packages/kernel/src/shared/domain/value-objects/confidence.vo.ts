import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { ValueObject } from "../value-object";

export const CONFIDENCE_LEVELS = ["LOW", "MEDIUM", "HIGH"] as const;
export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number];

const ORDER: Readonly<Record<ConfidenceLevel, number>> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
};

/**
 * Quanta fé se pode ter num resultado, e **por quê**.
 *
 * A justificativa é obrigatória. Confiança sem motivo declarado é opinião
 * disfarçada de metadado — e ela existe para ter consequência concreta: quem
 * consome a confiança (uma régua, um limiar) deve poder agir sobre ela, e só
 * pode explicar a ação se o motivo estiver gravado ao lado do nível.
 */
export class Confidence extends ValueObject {
  private constructor(
    readonly level: ConfidenceLevel,
    readonly rationale: string,
  ) {
    super();
  }

  static of(level: ConfidenceLevel, rationale: string): Confidence {
    if (!(CONFIDENCE_LEVELS as readonly string[]).includes(level)) {
      throw new InvalidArgumentError(
        `Unknown confidence level: ${level}. Expected: ${CONFIDENCE_LEVELS.join(", ")}.`,
      );
    }
    if (rationale.trim().length === 0) {
      throw new InvalidArgumentError("Confidence requires a rationale");
    }
    return new Confidence(level, rationale.trim());
  }

  compare(other: Confidence): number {
    return ORDER[this.level] - ORDER[other.level];
  }

  isAtLeast(level: ConfidenceLevel): boolean {
    return ORDER[this.level] >= ORDER[level];
  }

  /** A menor confiança entre duas. Uma cadeia vale o seu elo mais fraco. */
  static weakest(a: Confidence, b: Confidence): Confidence {
    return a.compare(b) <= 0 ? a : b;
  }

  override equals(other: Confidence): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor.name !== this.constructor.name) return false;
    return this.level === other.level && this.rationale === other.rationale;
  }

  override toString(): string {
    return this.level;
  }

  toJSON(): { level: ConfidenceLevel; rationale: string } {
    return { level: this.level, rationale: this.rationale };
  }
}
