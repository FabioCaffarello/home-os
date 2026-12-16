import type { Entity } from "../entity";

import { brandDomainError, domainErrorPredicate } from "./domain-error-brand";

export class NotFoundError extends Error {
  /** Reconhecível através de duas cópias do módulo. Ver `domain-error-brand`. */
  static override [Symbol.hasInstance] = domainErrorPredicate("NotFoundError");

  constructor(id: unknown, entityClass: new (...args: never[]) => Entity) {
    const idsMessage = Array.isArray(id) ? id.join(", ") : String(id);
    super(`${entityClass.name} Not Found using ID ${idsMessage}`);
    this.name = "NotFoundError";
    brandDomainError(this, "NotFoundError");
  }
}
