import EventEmitter2 from "eventemitter2";

import { Entity } from "./entity";
import type {
  DomainEventHandler,
  IDomainEvent,
} from "./events/domain-event.interface";

/**
 * Raiz de agregado. Portado de FC3, literal.
 *
 * `localMediator` dispara o evento apenas dentro do próprio agregado — é como
 * um agregado reage à própria mudança de estado. A publicação para fora do
 * agregado é responsabilidade do `DomainEventMediator`, depois do commit.
 */
export abstract class AggregateRoot extends Entity {
  events: Set<IDomainEvent> = new Set<IDomainEvent>();
  dispatchedEvents: Set<IDomainEvent> = new Set<IDomainEvent>();
  localMediator = new EventEmitter2();

  applyEvent(event: IDomainEvent): void {
    this.events.add(event);
    this.localMediator.emit(event.constructor.name, event);
  }

  registerHandler(event: string, handler: DomainEventHandler): void {
    this.localMediator.on(event, handler);
  }

  markEventAsDispatched(event: IDomainEvent): void {
    this.dispatchedEvents.add(event);
  }

  getUncommittedEvents(): IDomainEvent[] {
    return Array.from(this.events).filter(
      (event) => !this.dispatchedEvents.has(event),
    );
  }

  clearEvents(): void {
    this.events.clear();
    this.dispatchedEvents.clear();
  }
}
