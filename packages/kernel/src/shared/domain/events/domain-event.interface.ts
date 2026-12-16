import type { ValueObject } from "../value-object";

/**
 * Um evento de domínio.
 *
 * ### ⚠️ `event_name` é obrigatório, e existe por um defeito medido
 *
 * O `DomainEventMediator` publicava por `event.constructor.name`. **O bundler do
 * Next renomeia classes**: no projeto de origem, o nome de uma classe de evento
 * aparecia nos `.js.map` e em nenhum `.js` emitido do build de produção — a
 * classe estava lá, o nome não. Um `mediator.register('FactSetNormalized',
 * handler)` funcionaria sob `vitest`, sob `tsx` e em `next dev`, e **nunca
 * dispararia** em produção.
 *
 * Não era defeito enquanto nenhum assinante existia; passou a ser no dia em que
 * o primeiro foi registrado.
 *
 * É a terceira aparição da mesma família de armadilha herdada: identidade
 * derivada de algo que o bundler pode reescrever. As duas anteriores foram o
 * token de DI por referência e o `instanceof` no mapeamento de erro.
 *
 * **A regra:** o nome é um literal declarado na classe, nunca derivado dela.
 */
export interface IDomainEvent {
  aggregate_id: ValueObject;
  occurred_on: Date;
  event_version: number;
  /**
   * O nome pelo qual o evento é publicado e assinado.
   *
   * Literal, estável e independente do nome da classe. Mudá-lo é quebrar todo
   * assinante — trate como o `event_version` ao lado.
   */
  event_name: string;

  getIntegrationEvent?(): IIntegrationEvent;
}

export interface IIntegrationEvent<T = unknown> {
  event_version: number;
  occurred_on: Date;
  payload: T;
  /** Mesma regra do `IDomainEvent.event_name`: literal, nunca `constructor.name`. */
  event_name: string;
}

export type DomainEventHandler = (event: IDomainEvent) => void | Promise<void>;
