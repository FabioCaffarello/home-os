/**
 * Stable tags let boundaries recognize errors across duplicate modules within
 * one JavaScript realm. They do not bridge workers or processes. Explicit tags
 * avoid matching framework errors by name.
 */
const BRAND = Symbol.for("home-os.domain.error");

interface Branded {
  readonly [BRAND]?: readonly string[];
}

/** Adds explicit base-to-concrete tags consumed by each error predicate. */
export function brandDomainError(
  error: Error,
  ...tags: readonly string[]
): void {
  Object.defineProperty(error, BRAND, { value: tags, enumerable: false });
}

export function domainErrorPredicate(tag: string): (value: unknown) => boolean {
  return (value: unknown): boolean =>
    typeof value === "object" &&
    value !== null &&
    ((value as Branded)[BRAND]?.includes(tag) ?? false);
}
