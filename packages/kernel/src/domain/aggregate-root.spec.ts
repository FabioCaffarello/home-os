import { beforeEach, describe, expect, test, vi } from "vitest";
import { sequentialUuidGenerator } from "../../test/support/sequential-uuid";
import { AggregateRoot } from "./aggregate-root";
import type { IDomainEvent } from "./events/domain-event.interface";
import { Uuid } from "./value-objects/uuid.vo";

let nextUuid = sequentialUuidGenerator();

class StubEvent implements IDomainEvent {
  /* Literal: o bundler renomeia classe. Ver `domain-event.interface.ts`. */
  readonly event_name = "example.changed";
  occurred_on: Date;
  event_version = 1;

  constructor(
    public aggregate_id: Uuid,
    public name: string,
  ) {
    this.occurred_on = new Date("2026-12-24T12:00:00.000Z");
  }
}

class StubAggregateRoot extends AggregateRoot {
  aggregate_id: Uuid;
  name: string;
  field1 = "";

  constructor(name: string, id: Uuid) {
    super(id);
    this.aggregate_id = id;
    this.name = name;
    this.registerHandler("example.changed", (event) =>
      this.onStubEvent(event as StubEvent),
    );
  }

  get entity_id(): Uuid {
    return this.aggregate_id;
  }

  operation(): void {
    this.name = this.name.toUpperCase();
    this.applyEvent(new StubEvent(this.aggregate_id, this.name));
  }

  onStubEvent(event: StubEvent): void {
    this.field1 = event.name;
  }

  toJSON(): unknown {
    return {
      aggregate_id: this.aggregate_id,
      name: this.name,
      field1: this.field1,
    };
  }
}

describe("AggregateRoot", () => {
  beforeEach(() => {
    nextUuid = sequentialUuidGenerator();
  });

  test("o handler local reage ao próprio evento", () => {
    const aggregate = new StubAggregateRoot(
      "test name",
      Uuid.generate(nextUuid),
    );

    aggregate.operation();

    expect(aggregate.field1).toBe("TEST NAME");
  });

  test("despacha handlers locais na ordem de registro", () => {
    const aggregate = new StubAggregateRoot("name", Uuid.generate(nextUuid));
    const calls: string[] = [];
    aggregate.registerHandler("example.changed", () => {
      calls.push("first");
    });
    aggregate.registerHandler("example.changed", () => {
      calls.push("second");
    });

    aggregate.operation();

    expect(calls).toEqual(["first", "second"]);
  });

  test("mantém inscrições repetidas como notificações distintas", () => {
    const aggregate = new StubAggregateRoot("name", Uuid.generate(nextUuid));
    const handler = vi.fn();
    aggregate.registerHandler("example.changed", handler);
    aggregate.registerHandler("example.changed", handler);

    aggregate.operation();

    expect(handler).toHaveBeenCalledTimes(2);
  });

  test("preserva o evento pendente quando um handler local falha", () => {
    const aggregate = new StubAggregateRoot("name", Uuid.generate(nextUuid));
    aggregate.registerHandler("example.changed", () => {
      throw new Error("local handler failed");
    });

    expect(() => aggregate.operation()).toThrow("local handler failed");
    expect(aggregate.getUncommittedEvents()).toHaveLength(1);
  });

  test("event collection snapshots cannot mutate the aggregate lifecycle", () => {
    const aggregate = new StubAggregateRoot("name", Uuid.generate(nextUuid));
    aggregate.operation();
    const exposed = aggregate.events as Set<IDomainEvent>;
    // @ts-expect-error Aggregate event snapshots are read only by contract.
    aggregate.events.add(new StubEvent(aggregate.aggregate_id, "outside"));
    exposed.clear();
    expect(aggregate.getUncommittedEvents()).toHaveLength(1);

    const [event] = aggregate.getUncommittedEvents();
    if (!event) throw new Error("Expected a pending domain event");
    aggregate.markEventAsDispatched(event);
    const dispatched = aggregate.dispatchedEvents as Set<IDomainEvent>;
    dispatched.clear();
    expect(aggregate.dispatchedEvents.has(event)).toBe(true);
    expect(aggregate.getUncommittedEvents()).toHaveLength(0);
  });

  test("rejeita um evento sem nome antes de adicioná-lo ao agregado", () => {
    const aggregate = new StubAggregateRoot("name", Uuid.generate(nextUuid));
    const invalid = {
      ...new StubEvent(aggregate.aggregate_id, "name"),
      event_name: " ",
    };

    expect(() => aggregate.applyEvent(invalid)).toThrow(
      "Event name is required",
    );
    expect(aggregate.events.size).toBe(0);
    expect(() => aggregate.registerHandler("", () => {})).toThrow(
      "Event name is required",
    );
  });

  test("eventos não despachados ficam pendentes até serem marcados", () => {
    const aggregate = new StubAggregateRoot(
      "test name",
      Uuid.generate(nextUuid),
    );
    aggregate.operation();

    expect(aggregate.getUncommittedEvents()).toHaveLength(1);

    const [event] = aggregate.getUncommittedEvents();
    if (!event) throw new Error("Expected an uncommitted event");
    aggregate.markEventAsDispatched(event);

    expect(aggregate.getUncommittedEvents()).toHaveLength(0);
    expect(aggregate.events.size).toBe(1);
  });

  test("permite tentar novamente eventos após rollback", () => {
    const aggregate = new StubAggregateRoot(
      "test name",
      Uuid.generate(nextUuid),
    );
    aggregate.operation();
    const [event] = aggregate.getUncommittedEvents();
    if (!event) throw new Error("Expected an uncommitted event");
    aggregate.markEventAsDispatched(event);

    aggregate.resetDispatchedEvents();

    expect(aggregate.getUncommittedEvents()).toEqual([event]);
    expect(aggregate.events.size).toBe(1);
  });

  test("clearEvents limpa pendentes e despachados", () => {
    const aggregate = new StubAggregateRoot(
      "test name",
      Uuid.generate(nextUuid),
    );
    aggregate.operation();

    aggregate.clearEvents();

    expect(aggregate.events.size).toBe(0);
    expect(aggregate.dispatchedEvents.size).toBe(0);
  });
});
