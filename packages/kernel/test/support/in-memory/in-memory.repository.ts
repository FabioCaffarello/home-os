import type { Entity } from "../../../src/domain/entity";
import { NotFoundError } from "../../../src/domain/errors/not-found.error";
import type {
  IRepository,
  ISearchableRepository,
} from "../../../src/domain/repository/repository-interface";
import type {
  SearchParams,
  SortDirection,
} from "../../../src/domain/repository/search-params";
import { SearchResult } from "../../../src/domain/repository/search-result";
import type { ValueObject } from "../../../src/domain/value-object";

/**
 * In-memory repository adapter for domain and application tests.
 *
 * Útil para testes de casos de uso; não substitui testes do adaptador real.
 */
export abstract class InMemoryRepository<
  E extends Entity,
  EntityId extends ValueObject,
> implements IRepository<E, EntityId>
{
  private readonly storedItems: E[] = [];

  /** Rebuild an independent domain value from its persisted test snapshot. */
  protected abstract clone(entity: E): E;

  protected replaceStoredItems(entities: readonly E[]): void {
    this.storedItems.splice(
      0,
      this.storedItems.length,
      ...entities.map((entity) => this.clone(entity)),
    );
  }

  protected storedSnapshot(): E[] {
    return this.storedItems.map((item) => this.clone(item));
  }

  async insert(entity: E): Promise<void> {
    this.storedItems.push(this.clone(entity));
  }

  async bulkInsert(entities: E[]): Promise<void> {
    this.storedItems.push(...entities.map((entity) => this.clone(entity)));
  }

  async update(entity: E): Promise<void> {
    const indexFound = this.storedItems.findIndex((item) =>
      item.entity_id.equals(entity.entity_id),
    );
    if (indexFound === -1) {
      throw new NotFoundError(entity.entity_id, this.getEntity());
    }
    this.storedItems[indexFound] = this.clone(entity);
  }

  async delete(entity_id: EntityId): Promise<void> {
    const indexFound = this.storedItems.findIndex((item) =>
      item.entity_id.equals(entity_id),
    );
    if (indexFound === -1) {
      throw new NotFoundError(entity_id, this.getEntity());
    }
    this.storedItems.splice(indexFound, 1);
  }

  async findById(entity_id: EntityId): Promise<E | null> {
    const item = this.storedItems.find((candidate) =>
      candidate.entity_id.equals(entity_id),
    );
    return item ? this.clone(item) : null;
  }

  async findAll(): Promise<E[]> {
    return this.storedItems.map((item) => this.clone(item));
  }

  async findByIds(ids: EntityId[]): Promise<E[]> {
    // Evita repetir itens quando o mesmo id aparece duas vezes na entrada.
    return this.storedItems
      .filter((entity) => ids.some((id) => entity.entity_id.equals(id)))
      .map((entity) => this.clone(entity));
  }

  async existsById(
    ids: EntityId[],
  ): Promise<{ exists: EntityId[]; not_exists: EntityId[] }> {
    if (!ids.length) {
      return { exists: [], not_exists: [] };
    }

    if (this.storedItems.length === 0) {
      return { exists: [], not_exists: ids };
    }

    const existsId = new Set<EntityId>();
    const notExistsId = new Set<EntityId>();

    ids.forEach((id) => {
      const item = this.storedItems.find((entity) =>
        entity.entity_id.equals(id),
      );
      if (item) existsId.add(id);
      else notExistsId.add(id);
    });

    return {
      exists: Array.from(existsId.values()),
      not_exists: Array.from(notExistsId.values()),
    };
  }

  abstract getEntity(): new (...args: never[]) => E;
}

export abstract class InMemorySearchableRepository<
    E extends Entity,
    EntityId extends ValueObject,
    Filter = string,
  >
  extends InMemoryRepository<E, EntityId>
  implements ISearchableRepository<E, EntityId, Filter>
{
  sortableFields: string[] = [];

  async search(props: SearchParams<Filter>): Promise<SearchResult<E>> {
    const itemsFiltered = await this.applyFilter(
      this.storedSnapshot(),
      props.filter,
    );
    const itemsSorted = this.applySort(
      itemsFiltered,
      props.sort,
      props.sort_dir,
    );
    const itemsPaginated = this.applyPaginate(
      itemsSorted,
      props.page,
      props.per_page,
    );

    return new SearchResult({
      items: itemsPaginated,
      total: itemsFiltered.length,
      current_page: props.page,
      per_page: props.per_page,
    });
  }

  protected abstract applyFilter(
    items: E[],
    filter: Filter | null,
  ): Promise<E[]>;

  protected applyPaginate(
    items: E[],
    page: SearchParams["page"],
    per_page: SearchParams["per_page"],
  ): E[] {
    const start = (page - 1) * per_page;
    return items.slice(start, start + per_page);
  }

  protected applySort(
    items: E[],
    sort: string | null,
    sort_dir: SortDirection | null,
    custom_getter?: (sort: string, item: E) => unknown,
  ): E[] {
    if (!sort || !this.sortableFields.includes(sort)) {
      return items;
    }

    // Campos ordenáveis são escalares por contrato — `sortableFields` é
    // declarado pelo repositório concreto, não vem da borda.
    const read = (item: E): string | number =>
      (custom_getter
        ? custom_getter(sort, item)
        : (item as unknown as Record<string, unknown>)[sort]) as
        | string
        | number;

    return [...items].sort((a, b) => {
      const aValue = read(a);
      const bValue = read(b);

      if (aValue < bValue) return sort_dir === "asc" ? -1 : 1;
      if (aValue > bValue) return sort_dir === "asc" ? 1 : -1;
      return 0;
    });
  }
}
