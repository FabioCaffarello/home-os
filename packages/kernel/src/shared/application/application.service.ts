import type { DomainEventMediator } from "../domain/events/domain-event-mediator";
import type { IUnitOfWork } from "../domain/repository/unit-of-work.interface";

/**
 * Envelope transacional de um caso de uso. Portado de FC3.
 *
 * A ordem em `finish()` é o ponto todo: eventos de domínio são publicados
 * **antes** do commit (os handlers ainda participam da transação); eventos de
 * integração, **depois** (só saem quando o estado já é durável).
 *
 * Regra que acompanha esta classe: nenhuma chamada de coletor ou de LLM roda
 * dentro de `run()`. Um único escritor SQLite não pode ficar preso esperando
 * rede: a transação trava o banco para todo mundo pelo tempo da chamada mais
 * lenta, e um timeout de rede vira um banco bloqueado.
 */
export class ApplicationService {
  constructor(
    private uow: IUnitOfWork,
    private domainEventMediator: DomainEventMediator,
  ) {}

  async start(): Promise<void> {
    await this.uow.start();
  }

  async finish(): Promise<void> {
    const aggregateRoots = [...this.uow.getAggregateRoots()];

    for (const aggregateRoot of aggregateRoots) {
      await this.domainEventMediator.publish(aggregateRoot);
    }

    await this.uow.commit();

    for (const aggregateRoot of aggregateRoots) {
      await this.domainEventMediator.publishIntegrationEvents(aggregateRoot);
    }
  }

  /** O FC3 não aguarda o rollback aqui; aguardar evita rejeição não tratada. */
  async fail(): Promise<void> {
    await this.uow.rollback();
  }

  async run<T>(callback: () => Promise<T>): Promise<T> {
    await this.start();
    try {
      const result = await callback();
      await this.finish();
      return result;
    } catch (error) {
      await this.fail();
      throw error;
    }
  }
}
