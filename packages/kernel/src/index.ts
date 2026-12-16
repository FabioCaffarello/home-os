export { PACKAGE_INFO } from "./package-info";
export type { PackageInfo } from "./package-info";

/** An operation's expected outcome, without coupling domain code to a runtime. */
export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };
