/**
 * Object value equality kept independent of Node and other runtime APIs.
 * Supports primitives, arrays, dates, maps, sets, and plain object graphs.
 */
function deepEqual(
  left: unknown,
  right: unknown,
  seen = new WeakMap<object, WeakSet<object>>(),
): boolean {
  if (Object.is(left, right)) return true;
  if (
    typeof left !== "object" ||
    left === null ||
    typeof right !== "object" ||
    right === null
  ) {
    return false;
  }

  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right))
    return false;

  let paired = seen.get(left);
  if (paired?.has(right)) return true;
  if (!paired) {
    paired = new WeakSet<object>();
    seen.set(left, paired);
  }
  paired.add(right);

  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime());
  }

  if (left instanceof Map && right instanceof Map) {
    if (left.size !== right.size) return false;
    const unmatched = [...right.entries()];
    for (const [leftKey, leftValue] of left) {
      const index = unmatched.findIndex(
        ([rightKey, rightValue]) =>
          deepEqual(leftKey, rightKey, seen) &&
          deepEqual(leftValue, rightValue, seen),
      );
      if (index < 0) return false;
      unmatched.splice(index, 1);
    }
    return true;
  }

  if (left instanceof Set && right instanceof Set) {
    if (left.size !== right.size) return false;
    const unmatched = [...right.values()];
    for (const leftValue of left) {
      const index = unmatched.findIndex((rightValue) =>
        deepEqual(leftValue, rightValue, seen),
      );
      if (index < 0) return false;
      unmatched.splice(index, 1);
    }
    return true;
  }

  const leftKeys = Reflect.ownKeys(left);
  const rightKeys = Reflect.ownKeys(right);
  if (leftKeys.length !== rightKeys.length) return false;

  return leftKeys.every(
    (key) =>
      rightKeys.includes(key) &&
      deepEqual(
        (left as Record<PropertyKey, unknown>)[key],
        (right as Record<PropertyKey, unknown>)[key],
        seen,
      ),
  );
}

/** An object's identity is determined by its content, not by an id. */
export abstract class ValueObject {
  public equals(vo: this): boolean {
    if (vo === null || vo === undefined) return false;
    if (vo.constructor !== this.constructor) return false;
    return deepEqual(vo, this);
  }
}
