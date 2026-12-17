import { Notification } from "./validators/notification";
import type { ValueObject } from "./value-object";

/** Domain entity with stable value-object identity and validation state. */
export abstract class Entity<Id extends ValueObject = ValueObject> {
  readonly notification = new Notification();

  protected constructor(readonly id: Id) {}

  /** Compatibility name used by repository contracts. */
  get entity_id(): Id {
    return this.id;
  }

  equals(other: Entity<Id> | null | undefined): boolean {
    return (
      other !== null &&
      other !== undefined &&
      other.constructor === this.constructor &&
      this.id.equals(other.id)
    );
  }

  abstract toJSON(): unknown;
}
