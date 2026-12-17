import type { Entity } from "../entity";
import { EntityValidationError } from "./validation.error";

/** Converts accumulated validation failures to the domain validation error. */
export function assertEntityIsValid(entity: Entity): void {
  if (entity.notification.hasErrors()) {
    throw new EntityValidationError(entity.notification.toJSON());
  }
}
