import { brandDomainError, domainErrorPredicate } from "./domain-error-brand";

export class InvalidArgumentError extends Error {
  /** Reconhecível através de duas cópias do módulo. Ver `domain-error-brand`. */
  static override [Symbol.hasInstance] = domainErrorPredicate(
    "InvalidArgumentError",
  );

  constructor(message: string) {
    super(message);
    this.name = "InvalidArgumentError";
    brandDomainError(this, "InvalidArgumentError");
  }
}
