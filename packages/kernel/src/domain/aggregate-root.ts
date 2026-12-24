import { Entity } from "./entity";
import { InvalidArgumentError } from "./errors/invalid-argument.error";
import type {
  DomainEventHandler,
  IDomainEvent,
} from "./events/domain-event.interface";
import type { ValueObject } from "./value-object";

/**
 * Aggregate root tracks uncommitted domain events and optional local handlers.
 * External publication is coordinated with the unit of work.
 */
export abstract class AggregateRoot<
  Id extends ValueObject = ValueObject,
> extends Entity<Id> {
  protected constructor(id: Id) {
    super(id);
  }

  private readonly pendingEvents = new Set<IDomainEvent>();
  private readonly completedEvents = new Set<IDomainEvent>();

  /** Snapshots prevent callers from mutating the aggregate event lifecycle. */
  get events(): ReadonlySet<IDomainEvent> {
    return new Set(this.pendingEvents);
  }

  get dispatchedEvents(): ReadonlySet<IDomainEvent> {
    return new Set(this.completedEvents);
  }
  private readonly localHandlers = new Map<string, DomainEventHandler[]>();

  applyEvent(event: IDomainEvent): void {
    if (
      typeof event.event_name !== "string" ||
      event.event_name.trim() === ""
    ) {
      throw new InvalidArgumentError("Event name is required.");
    }
    this.pendingEvents.add(event);
    for (const handler of this.localHandlers.get(event.event_name) ?? []) {
      handler(event);
    }
  }

  registerHandler(event: string, handler: DomainEventHandler): void {
    if (typeof event !== "string" || event.trim() === "") {
      throw new InvalidArgumentError("Event name is required.");
    }
    const handlers = this.localHandlers.get(event) ?? [];
    handlers.push(handler);
    this.localHandlers.set(event, handlers);
  }

  markEventAsDispatched(event: IDomainEvent): void {
    this.completedEvents.add(event);
  }

  resetDispatchedEvents(): void {
    this.completedEvents.clear();
  }

  getUncommittedEvents(): IDomainEvent[] {
    return Array.from(this.pendingEvents).filter(
      (event) => !this.completedEvents.has(event),
    );
  }

  clearEvents(): void {
    this.pendingEvents.clear();
    this.completedEvents.clear();
  }
}
