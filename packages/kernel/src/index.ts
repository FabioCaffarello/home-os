/** An operation's expected outcome, without coupling domain code to a runtime. */
export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };
