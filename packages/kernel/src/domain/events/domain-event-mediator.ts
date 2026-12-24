import type { AggregateRoot } from "../aggregate-root";
import { InvalidArgumentError } from "../errors/invalid-argument.error";
import type {
  DomainEventHandler,
  IDomainEvent,
  IIntegrationEvent,
} from "./domain-event.interface";

/** Minimal event transport required by the mediator. */
export interface DomainEventDispatcher {
  on(event: string, handler: DomainEventHandler): unknown;
  emitAsync(
    event: string,
    payload: IDomainEvent | IIntegrationEvent,
  ): Promise<unknown>;
}

/**
 * Publishes aggregate domain events through an injected dispatcher.
 *
 * This class does not own transaction timing or persistence. A production
 * transaction coordinator must decide when each method is safe to call.
 * Current Home OS aggregates have no production event consumers.
 *
 * Event topics come from the event contract, never from class names.
 *
 * A required literal name stays stable under minification and makes missing
 * event contracts fail before dispatch.
 */
export class DomainEventMediator {
  constructor(private eventEmitter: DomainEventDispatcher) {}

  register(event: string, handler: DomainEventHandler): void {
    this.eventEmitter.on(assertNamed(event, "register"), handler);
  }

  async publish(aggregateRoot: AggregateRoot): Promise<void> {
    for (const event of aggregateRoot.getUncommittedEvents()) {
      // A retry may rerun handlers that completed before another handler failed.
      await this.eventEmitter.emitAsync(nameOf(event), event);
      aggregateRoot.markEventAsDispatched(event);
    }
  }

  async publishIntegrationEvents(aggregateRoot: AggregateRoot): Promise<void> {
    for (const event of aggregateRoot.events) {
      const integrationEvent = event.getIntegrationEvent?.();
      if (!integrationEvent) continue;

      await this.eventEmitter.emitAsync(
        nameOf(integrationEvent),
        integrationEvent,
      );
    }
  }
}

/**
 * Returns an explicit event name and rejects invalid contracts before dispatch.
 */
function nameOf(event: IDomainEvent | IIntegrationEvent): string {
  return assertNamed(event.event_name, event.constructor.name);
}

function assertNamed(name: string | undefined, context: string): string {
  if (typeof name !== "string" || name.trim() === "") {
    throw new InvalidArgumentError(
      `Event name is required and must be a literal (${context}). ` +
        "Deriving it from the class name breaks under a bundler that renames classes.",
    );
  }

  return name;
}
