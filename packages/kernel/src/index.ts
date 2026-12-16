export { Entity } from "./shared/domain/entity";
export { InvalidUuidError, Uuid } from "./shared/domain/value-objects/uuid.vo";
export { ValueObject } from "./shared/domain/value-object";

/** An operation's expected outcome, without coupling domain code to a runtime. */
export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };
