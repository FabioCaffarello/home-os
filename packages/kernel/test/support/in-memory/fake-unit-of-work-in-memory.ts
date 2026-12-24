import type { AggregateRoot } from "../../../src/domain/aggregate-root";
import type { IUnitOfWork } from "../../../src/domain/repository/unit-of-work.interface";

/** Unit of Work test adapter without transaction or persistence semantics. */
export class UnitOfWorkFakeInMemory implements IUnitOfWork {
  private aggregateRoots: Set<AggregateRoot> = new Set<AggregateRoot>();

  async start(): Promise<void> {
    return;
  }

  async commit(): Promise<void> {
    this.aggregateRoots.clear();
  }

  async rollback(): Promise<void> {
    this.aggregateRoots.clear();
  }

  do<T>(workFn: (uow: IUnitOfWork) => Promise<T>): Promise<T> {
    return workFn(this);
  }

  addAggregateRoot(aggregateRoot: AggregateRoot): void {
    this.aggregateRoots.add(aggregateRoot);
  }

  getAggregateRoots(): AggregateRoot[] {
    return [...this.aggregateRoots];
  }
}
