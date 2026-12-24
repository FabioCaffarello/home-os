import { beforeEach, describe, expect, it, vi } from "vitest";
import { sequentialUuidGenerator } from "../../../test/support/sequential-uuid";
import { AggregateRoot } from "../aggregate-root";
import { InvalidArgumentError } from "../errors/invalid-argument.error";
import { Uuid } from "../value-objects/uuid.vo";
import type { IDomainEvent, IIntegrationEvent } from "./domain-event.interface";
import {
  type DomainEventDispatcher,
  DomainEventMediator,
} from "./domain-event-mediator";

const nextUuid = sequentialUuidGenerator();

const STUB_EVENT = "StubEvent";
const STUB_INTEGRATION_EVENT = "StubIntegrationEvent";

class FakeDomainEventDispatcher implements DomainEventDispatcher {
  private readonly handlers = new Map<
    string,
    Array<(event: IDomainEvent) => void | Promise<void>>
  >();

  on(
    event: string,
    handler: (event: IDomainEvent) => void | Promise<void>,
  ): void {
    const handlers = this.handlers.get(event) ?? [];
    handlers.push(handler);
    this.handlers.set(event, handlers);
  }

  async emitAsync(
    event: string,
    payload: IDomainEvent | IIntegrationEvent,
  ): Promise<unknown> {
    return Promise.all(
      (this.handlers.get(event) ?? []).map((handler) =>
        handler(payload as IDomainEvent),
      ),
    );
  }
}

class StubEvent implements IDomainEvent {
  occurred_on: Date;
  event_version = 1;
  /** Literal, e não `this.constructor.name` — é a regra que este arquivo prova. */
  event_name = STUB_EVENT;

  constructor(
    public aggregate_id: Uuid,
    public name: string,
  ) {
    this.occurred_on = new Date("2026-12-24T12:00:00.000Z");
  }

  getIntegrationEvent(): StubIntegrationEvent {
    return new StubIntegrationEvent(this);
  }
}

class StubIntegrationEvent implements IIntegrationEvent {
  occurred_on: Date;
  event_version: number;
  payload: unknown;
  event_name = STUB_INTEGRATION_EVENT;

  constructor(event: StubEvent) {
    this.occurred_on = event.occurred_on;
    this.event_version = event.event_version;
    this.payload = event;
  }
}

class StubAggregate extends AggregateRoot<Uuid> {
  name = "";

  constructor() {
    super(Uuid.generate(nextUuid));
  }

  action(name: string): void {
    this.name = name;
    this.applyEvent(new StubEvent(this.id, this.name));
  }

  toJSON(): unknown {
    return { id: this.id.toString(), name: this.name };
  }
}

describe("DomainEventMediator", () => {
  let mediator: DomainEventMediator;
  let eventEmitter: FakeDomainEventDispatcher;

  beforeEach(() => {
    eventEmitter = new FakeDomainEventDispatcher();
    mediator = new DomainEventMediator(eventEmitter);
  });

  it("publica o evento de domínio para o handler registrado", async () => {
    expect.assertions(1);

    mediator.register(STUB_EVENT, async (event) => {
      expect((event as StubEvent).name).toBe("test");
    });

    const aggregate = new StubAggregate();
    aggregate.action("test");

    // A segunda publicação não deve reemitir: o evento já foi marcado.
    await mediator.publish(aggregate);
    await mediator.publish(aggregate);
  });

  it("funciona com um transporte que implementa apenas o contrato do domínio", async () => {
    const on = vi.fn();
    const emitAsync = vi.fn().mockResolvedValue([]);
    const independentMediator = new DomainEventMediator({ on, emitAsync });
    const handler = vi.fn();
    independentMediator.register(STUB_EVENT, handler);
    const aggregate = new StubAggregate();
    aggregate.action("test");

    await independentMediator.publish(aggregate);

    expect(on).toHaveBeenCalledWith(STUB_EVENT, handler);
    expect(emitAsync).toHaveBeenCalledWith(
      STUB_EVENT,
      expect.objectContaining({ name: "test" }),
    );
    expect(aggregate.getUncommittedEvents()).toHaveLength(0);
  });

  it("⚠️ o handler dispara mesmo com a classe renomeada — a simulação do bundler", async () => {
    /*
     * **O teste que prova que o nome não depende da classe.**
     *
     * `Function.name` é configurável, e é exatamente o que um minificador
     * reescreve. Renomear a classe aqui reproduz o build de produção do Next sem
     * precisar buildar: se o mediador voltar a publicar por `constructor.name`,
     * o tópico vira `a` e este teste falha — que é a única forma de o defeito
     * aparecer antes de um assinante deixar de disparar em produção.
     */
    Object.defineProperty(StubEvent, "name", {
      value: "a",
      configurable: true,
    });

    try {
      expect.assertions(2);

      expect(StubEvent.name).toBe("a");
      mediator.register(STUB_EVENT, async (event) => {
        expect((event as StubEvent).name).toBe("minificado");
      });

      const aggregate = new StubAggregate();
      aggregate.action("minificado");

      await mediator.publish(aggregate);
    } finally {
      Object.defineProperty(StubEvent, "name", {
        value: "StubEvent",
        configurable: true,
      });
    }
  });

  it("recusa evento sem nome, em vez de publicar num tópico indefinido", async () => {
    // Um evento sem nome publicaria em `undefined` e ninguém o receberia — em
    // silêncio, que é o modo de falha que a checagem existe para eliminar.
    const aggregate = new StubAggregate();
    aggregate.action("test");
    const [event] = Array.from(aggregate.events);
    (event as StubEvent).event_name = "" as never;

    await expect(mediator.publish(aggregate)).rejects.toThrow(
      InvalidArgumentError,
    );
  });

  it("recusa registrar assinante sem nome", async () => {
    expect(() => mediator.register("", () => undefined)).toThrow(
      InvalidArgumentError,
    );
  });

  it("mantém evento pendente se um handler falhar e permite nova tentativa", async () => {
    const handler = vi.fn().mockRejectedValueOnce(new Error("handler failed"));
    mediator.register(STUB_EVENT, handler);
    const aggregate = new StubAggregate();
    aggregate.action("test");

    await expect(mediator.publish(aggregate)).rejects.toThrow("handler failed");
    expect(aggregate.getUncommittedEvents()).toHaveLength(1);
    await mediator.publish(aggregate);
    expect(handler).toHaveBeenCalledTimes(2);
    expect(aggregate.getUncommittedEvents()).toHaveLength(0);
  });

  it("não publica evento de integração quando o evento não expõe um", async () => {
    const spyEmitAsync = vi.spyOn(eventEmitter, "emitAsync");

    const aggregate = new StubAggregate();
    aggregate.action("test");
    const [event] = Array.from(aggregate.events);
    (event as StubEvent).getIntegrationEvent = undefined as never;

    await mediator.publishIntegrationEvents(aggregate);

    expect(spyEmitAsync).not.toHaveBeenCalled();
  });

  it("publica o evento de integração com payload e metadados", async () => {
    expect.assertions(4);

    mediator.register(STUB_INTEGRATION_EVENT, async (event) => {
      const integration = event as unknown as StubIntegrationEvent;
      expect(integration.event_name).toBe(STUB_INTEGRATION_EVENT);
      expect(integration.event_version).toBe(1);
      expect(integration.occurred_on).toBeInstanceOf(Date);
      expect((integration.payload as StubEvent).name).toBe("test");
    });

    const aggregate = new StubAggregate();
    aggregate.action("test");

    await mediator.publishIntegrationEvents(aggregate);
  });

  it("⚠️ o evento de integração também usa o nome declarado, e não a classe", async () => {
    /*
     * O defeito era mais gritante deste lado: `IIntegrationEvent` **já declarava**
     * `event_name`, e o mediador o ignorava em favor de `constructor.name`.
     */
    Object.defineProperty(StubIntegrationEvent, "name", {
      value: "b",
      configurable: true,
    });

    try {
      expect.assertions(1);

      mediator.register(STUB_INTEGRATION_EVENT, async (event) => {
        expect((event as unknown as StubIntegrationEvent).event_name).toBe(
          STUB_INTEGRATION_EVENT,
        );
      });

      const aggregate = new StubAggregate();
      aggregate.action("test");

      await mediator.publishIntegrationEvents(aggregate);
    } finally {
      Object.defineProperty(StubIntegrationEvent, "name", {
        value: "StubIntegrationEvent",
        configurable: true,
      });
    }
  });
});
