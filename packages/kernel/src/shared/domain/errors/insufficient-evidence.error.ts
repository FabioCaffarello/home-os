import { brandDomainError, domainErrorPredicate } from "./domain-error-brand";
import { InvalidArgumentError } from "./invalid-argument.error";

export interface InsufficientEvidenceInput {
  /** O que se tentava concluir. Ex.: `evolução patrimonial do parlamentar 204554`. */
  readonly subject: string;
  /** Os fatos que faltam. Nunca vazio — ver o construtor. */
  readonly missing: readonly string[];
  /** O que fica bloqueado enquanto faltarem. */
  readonly blocks?: readonly string[];
}

/**
 * O sistema não tem base para concluir.
 *
 * **Não é falha.** É um estado de domínio de primeira classe: o sistema tem o
 * direito de não saber, e isso precisa ser visível em vez de escondido atrás de
 * um erro genérico ou, pior, de um número inventado. Na web sai como HTTP 200,
 * com tela própria que diz o que falta; no CLI, como código de saída 3
 * (`EXIT_CODE.INSUFFICIENT_EVIDENCE`).
 *
 * É `Error` por conveniência de propagação — interrompe o fluxo de onde surgiu
 * sem que cada camada intermediária precise carregar um `Either`. O que decide
 * que ele não é falha é a borda, ao traduzi-lo.
 */
export class InsufficientEvidenceError extends Error {
  /** Reconhecível através de duas cópias do módulo. Ver `domain-error-brand`. */
  static override [Symbol.hasInstance] = domainErrorPredicate(
    "InsufficientEvidenceError",
  );

  readonly subject: string;
  readonly missing: readonly string[];
  readonly blocks: readonly string[];

  constructor(input: InsufficientEvidenceInput) {
    // Um "não sei" sem o que falta é indistinguível de um bug engolido: a tela
    // teria o que dizer ao usuário, mas não o que ele precisa providenciar.
    if (input.missing.length === 0) {
      throw new InvalidArgumentError(
        "InsufficientEvidenceError exige ao menos um item em `missing`: " +
          "não saber por quê não é um estado legítimo.",
      );
    }

    super(
      `Evidência insuficiente para ${input.subject}: faltam ${input.missing.join(", ")}.`,
    );

    this.name = "InsufficientEvidenceError";
    brandDomainError(this, "InsufficientEvidenceError");
    this.subject = input.subject;
    this.missing = [...input.missing];
    this.blocks = [...(input.blocks ?? [])];
  }
}
