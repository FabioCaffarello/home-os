import type { DomainEventMediator } from "../domain/events/domain-event-mediator";
import type { IUnitOfWork } from "../domain/repository/unit-of-work.interface";

/**
 * Coordinates a use case with a unit of work and domain event publication.
 *
 * A ordem em `finish()` é o ponto todo: eventos de domínio são publicados
 * **antes** do commit (os handlers ainda participam da transação); eventos de
 * integração, **depois** (só saem quando o estado já é durável).
 * Falhas após o commit são propagadas, sem rollback. Esta publicação em
 * memória não garante entrega durável; integrações que precisem de garantia
 * devem implementar persistência transacional de eventos. Rollback rearma os
 * eventos de domínio para nova tentativa; handlers precisam tolerar repetição.
 *
 * Operações externas demoradas não devem manter uma transação aberta.
 */
export class ApplicationService {
  constructor(
    private uow: IUnitOfWork,
    private domainEventMediator: DomainEventMediator,
  ) {}

  async start(): Promise<void> {
    await this.uow.start();
  }

  async finish(onCommitted?: () => void): Promise<void> {
    const aggregateRoots = [...this.uow.getAggregateRoots()];

    for (const aggregateRoot of aggregateRoots) {
      await this.domainEventMediator.publish(aggregateRoot);
    }

    await this.uow.commit();
    onCommitted?.();

    for (const aggregateRoot of aggregateRoots) {
      await this.domainEventMediator.publishIntegrationEvents(aggregateRoot);
    }
  }

  /** Await rollback so failures remain observable and handled. */
  async fail(): Promise<void> {
    const aggregateRoots = this.uow.getAggregateRoots();
    try {
      await this.uow.rollback();
    } finally {
      for (const aggregateRoot of aggregateRoots) {
        aggregateRoot.resetDispatchedEvents();
      }
    }
  }

  /**
   * Any resolved value, including a domain Result failure, commits. Callers that
   * need to persist a rejection or audit outcome must model that explicitly;
   * only thrown failures trigger rollback here.
   */
  async run<T>(callback: () => Promise<T>): Promise<T> {
    await this.start();
    let committed = false;
    try {
      const result = await callback();
      await this.finish(() => {
        committed = true;
      });
      return result;
    } catch (error) {
      if (!committed) {
        try {
          await this.fail();
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            "Operation and rollback both failed",
          );
        }
      }
      throw error;
    }
  }
}
