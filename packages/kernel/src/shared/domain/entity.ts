import type { ValueObject } from "./value-object";

/** Identity equality shared by domain entities, independent of persistence. */
export abstract class Entity<Id extends ValueObject> {
  protected constructor(readonly id: Id) {}

  equals(other: Entity<Id> | null | undefined): boolean {
    return (
      other !== null &&
      other !== undefined &&
      other.constructor === this.constructor &&
      this.id.equals(other.id)
    );
  }
}
