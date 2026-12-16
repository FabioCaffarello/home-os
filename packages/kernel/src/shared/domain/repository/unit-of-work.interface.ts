import type { AggregateRoot } from "../aggregate-root";

/**
 * Unidade de trabalho. Portado de FC3.
 *
 * `do()` é assíncrono — foi o que determinou a escolha do driver de SQLite
 * (ver ADR-0004). A implementação sobre libsql é a `UnitOfWorkLibsql`.
 */
export interface IUnitOfWork {
  start(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  getTransaction(): unknown;
  do<T>(workFn: (uow: IUnitOfWork) => Promise<T>): Promise<T>;
  addAggregateRoot(aggregateRoot: AggregateRoot): void;
  getAggregateRoots(): AggregateRoot[];
}
