import type { ValueObject } from "../value-object";

/** Domain event contract with a stable, explicit dispatch name. */
export interface IDomainEvent {
  aggregate_id: ValueObject;
  occurred_on: Date;
  event_version: number;
  /** Stable topic name; changing it can break registered handlers. */
  event_name: string;

  getIntegrationEvent?(): IIntegrationEvent;
}

export interface IIntegrationEvent<T = unknown> {
  event_version: number;
  occurred_on: Date;
  payload: T;
  /** Stable topic name, independent of the integration event class name. */
  event_name: string;
}

export type DomainEventHandler = (event: IDomainEvent) => void | Promise<void>;
