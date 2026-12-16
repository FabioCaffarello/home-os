import type { Entity } from "../entity";
import { EntityValidationError } from "./validation.error";

/**
 * Converte a notificação acumulada de um agregado em exceção.
 *
 * É a ponte entre o Notification Pattern — que acumula — e a borda da
 * aplicação, que precisa de um erro para mapear em 422. O FC3 repete estas
 * duas linhas em todo use case; aqui elas moram num lugar só.
 */
export function assertEntityIsValid(entity: Entity): void {
  if (entity.notification.hasErrors()) {
    throw new EntityValidationError(entity.notification.toJSON());
  }
}
