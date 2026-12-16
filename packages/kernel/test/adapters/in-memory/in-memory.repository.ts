import type { Entity } from "../../../src/shared/domain/entity";
import { InvalidArgumentError } from "../../../src/shared/domain/errors/invalid-argument.error";
import { NotFoundError } from "../../../src/shared/domain/errors/not-found.error";
import type {
  IRepository,
  ISearchableRepository,
} from "../../../src/shared/domain/repository/repository-interface";
import type {
  SearchParams,
  SortDirection,
} from "../../../src/shared/domain/repository/search-params";
import { SearchResult } from "../../../src/shared/domain/repository/search-result";
import type { ValueObject } from "../../../src/shared/domain/value-object";

/**
 * Repositório em memória. Portado de FC3.
 *
 * Existe desde o dia 1 ao lado de cada repositório real: use cases são testados
 * contra este, repositórios contra SQLite de verdade.
 */
export abstract class InMemoryRepository<
  E extends Entity,
  EntityId extends ValueObject,
> implements IRepository<E, EntityId>
{
  items: E[] = [];

  async insert(entity: E): Promise<void> {
    this.items.push(entity);
  }

  async bulkInsert(entities: E[]): Promise<void> {
    this.items.push(...entities);
  }

  async update(entity: E): Promise<void> {
    const indexFound = this.items.findIndex((item) =>
      item.entity_id.equals(entity.entity_id),
    );
    if (indexFound === -1) {
      throw new NotFoundError(entity.entity_id, this.getEntity());
    }
    this.items[indexFound] = entity;
  }

  async delete(entity_id: EntityId): Promise<void> {
    const indexFound = this.items.findIndex((item) =>
      item.entity_id.equals(entity_id),
    );
    if (indexFound === -1) {
      throw new NotFoundError(entity_id, this.getEntity());
    }
    this.items.splice(indexFound, 1);
  }

  async findById(entity_id: EntityId): Promise<E | null> {
    const item = this.items.find((candidate) =>
      candidate.entity_id.equals(entity_id),
    );
    return item ?? null;
  }

  async findAll(): Promise<E[]> {
    return this.items;
  }

  async findByIds(ids: EntityId[]): Promise<E[]> {
    // Evita repetir itens quando o mesmo id aparece duas vezes na entrada.
    return this.items.filter((entity) =>
      ids.some((id) => entity.entity_id.equals(id)),
    );
  }

  async existsById(
    ids: EntityId[],
  ): Promise<{ exists: EntityId[]; not_exists: EntityId[] }> {
    if (!ids.length) {
      throw new InvalidArgumentError(
        "ids must be an array with at least one element",
      );
    }

    if (this.items.length === 0) {
      return { exists: [], not_exists: ids };
    }

    const existsId = new Set<EntityId>();
    const notExistsId = new Set<EntityId>();

    ids.forEach((id) => {
      const item = this.items.find((entity) => entity.entity_id.equals(id));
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
    const itemsFiltered = await this.applyFilter(this.items, props.filter);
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
