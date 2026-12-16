import type EventEmitter2 from "eventemitter2";

import { InvalidArgumentError } from "../errors/invalid-argument.error";

import type { AggregateRoot } from "../aggregate-root";
import type {
  DomainEventHandler,
  IDomainEvent,
  IIntegrationEvent,
} from "./domain-event.interface";

/**
 * Publica eventos de domínio dos agregados. Portado de FC3.
 *
 * `publish` é chamado antes do commit — os handlers ainda estão dentro da
 * transação. `publishIntegrationEvents` roda depois, quando o estado já é
 * durável. Ver `ApplicationService`.
 *
 * ### ⚠️ O nome vem do evento, e não da classe
 *
 * Publicava por `constructor.name`, e o bundler do Next renomeia classes — o
 * cabeçalho de `domain-event.interface.ts` conta o caso, medido num build de
 * produção. Agora o nome é um literal declarado no evento, e um evento
 * sem nome é **recusado alto** em vez de virar um tópico chamado `undefined` que
 * ninguém assina.
 *
 * `publishIntegrationEvents` tinha o mesmo defeito, e ele era mais gritante:
 * `IIntegrationEvent` **já declarava** `event_name`, e o mediador o ignorava.
 */
export class DomainEventMediator {
  constructor(private eventEmitter: EventEmitter2) {}

  register(event: string, handler: DomainEventHandler): void {
    this.eventEmitter.on(assertNamed(event, "register"), handler);
  }

  async publish(aggregateRoot: AggregateRoot): Promise<void> {
    for (const event of aggregateRoot.getUncommittedEvents()) {
      aggregateRoot.markEventAsDispatched(event);
      await this.eventEmitter.emitAsync(nameOf(event), event);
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
 * O nome do evento, recusado quando ausente.
 *
 * **Falhar alto é o ponto.** Um evento sem nome publicaria no tópico `undefined`
 * e nenhum assinante o receberia — em silêncio, que é o modo de falha que este
 * arquivo inteiro existe para eliminar.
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
