import type { FieldsErrors } from "./validator-fields-interface";

import {
  brandDomainError,
  domainErrorPredicate,
} from "../errors/domain-error-brand";

export abstract class BaseValidationError extends Error {
  /**
   * Reconhecível através de duas cópias do módulo. Ver `domain-error-brand`.
   *
   * A marca é da **base**, e não de cada subclasse: `mapError` pergunta por
   * `BaseValidationError`, e é essa a pergunta que precisa atravessar.
   */
  static override [Symbol.hasInstance] = domainErrorPredicate(
    "BaseValidationError",
  );

  constructor(
    public error: FieldsErrors[],
    message = "Validation Error",
  ) {
    super(message);
  }

  count(): number {
    return Object.keys(this.error).length;
  }
}

export class ValidationError extends Error {}

/** Agregado inválido: as invariantes do domínio não foram satisfeitas. */
export class EntityValidationError extends BaseValidationError {
  static override [Symbol.hasInstance] = domainErrorPredicate(
    "EntityValidationError",
  );

  constructor(public override error: FieldsErrors[]) {
    super(error, "Entity Validation Error");
    this.name = "EntityValidationError";
    brandDomainError(this, "BaseValidationError", "EntityValidationError");
  }
}

export class SearchValidationError extends BaseValidationError {
  static override [Symbol.hasInstance] = domainErrorPredicate(
    "SearchValidationError",
  );

  constructor(error: FieldsErrors[]) {
    super(error, "Search Validation Error");
    this.name = "SearchValidationError";
    brandDomainError(this, "BaseValidationError", "SearchValidationError");
  }
}

/**
 * Dado persistido que não reconstrói um agregado válido.
 *
 * Lançado pelos mappers. Dado corrompido precisa falhar alto, não virar um
 * agregado meio preenchido que produz um número errado três camadas adiante.
 */
export class LoadEntityError extends BaseValidationError {
  static override [Symbol.hasInstance] =
    domainErrorPredicate("LoadEntityError");

  constructor(public override error: FieldsErrors[]) {
    super(error, "LoadEntityError");
    this.name = "LoadEntityError";
    brandDomainError(this, "BaseValidationError", "LoadEntityError");
  }
}
