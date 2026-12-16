import { beforeEach, describe, expect, it, test, vi } from "vitest";

import { Entity } from "../../../src/shared/domain/entity";
import { SearchParams } from "../../../src/shared/domain/repository/search-params";
import { SearchResult } from "../../../src/shared/domain/repository/search-result";
import type { Uuid } from "../../../src/shared/domain/value-objects/uuid.vo";
import { InMemorySearchableRepository } from "./in-memory.repository";
import { freshUuid } from "../../uuid";

type StubEntityConstructorProps = {
  entity_id?: Uuid;
  name: string;
  amount: number;
};

class StubEntity extends Entity {
  entity_id: Uuid;
  name: string;
  amount: number;

  constructor(props: StubEntityConstructorProps) {
    super();
    this.entity_id = props.entity_id ?? freshUuid();
    this.name = props.name;
    this.amount = +props.amount;
  }

  toJSON(): unknown {
    return { id: this.entity_id.id, name: this.name, amount: this.amount };
  }
}

class StubInMemorySearchableRepository extends InMemorySearchableRepository<
  StubEntity,
  Uuid
> {
  override sortableFields: string[] = ["name"];

  getEntity(): new (...args: never[]) => StubEntity {
    return StubEntity;
  }

  protected async applyFilter(
    items: StubEntity[],
    filter: string | null,
  ): Promise<StubEntity[]> {
    if (!filter) return items;

    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(filter.toLowerCase()) ||
        item.amount.toString() === filter,
    );
  }
}

/** Acesso aos métodos protegidos, como o spec original do FC3 faz. */
type Internals = {
  applyFilter(
    items: StubEntity[],
    filter: string | null,
  ): Promise<StubEntity[]>;
  applySort(
    items: StubEntity[],
    sort: string | null,
    sort_dir: "asc" | "desc" | null,
  ): StubEntity[];
  applyPaginate(
    items: StubEntity[],
    page: number,
    per_page: number,
  ): StubEntity[];
};

function at<T>(items: T[], index: number): T {
  const item = items[index];
  if (item === undefined)
    throw new Error(`Missing test item at index ${index}`);
  return item;
}

describe("InMemorySearchableRepository", () => {
  let repository: StubInMemorySearchableRepository;
  let internals: Internals;

  beforeEach(() => {
    repository = new StubInMemorySearchableRepository();
    internals = repository as unknown as Internals;
  });

  describe("applyFilter", () => {
    it("não filtra quando o filtro é null", async () => {
      const items = [new StubEntity({ name: "name value", amount: 5 })];
      const spyFilterMethod = vi.spyOn(items, "filter");

      expect(await internals.applyFilter(items, null)).toStrictEqual(items);
      expect(spyFilterMethod).not.toHaveBeenCalled();
    });

    it("filtra por nome ou valor, sem diferenciar caixa", async () => {
      const items = [
        new StubEntity({ name: "test", amount: 5 }),
        new StubEntity({ name: "TEST", amount: 5 }),
        new StubEntity({ name: "fake", amount: 0 }),
      ];

      expect(await internals.applyFilter(items, "TEST")).toStrictEqual([
        items[0],
        items[1],
      ]);
      expect(await internals.applyFilter(items, "5")).toStrictEqual([
        items[0],
        items[1],
      ]);
      expect(await internals.applyFilter(items, "no-filter")).toHaveLength(0);
    });
  });

  describe("applySort", () => {
    it("não ordena por campo fora de sortableFields", () => {
      const items = [
        new StubEntity({ name: "b", amount: 5 }),
        new StubEntity({ name: "a", amount: 5 }),
      ];

      expect(internals.applySort(items, null, null)).toStrictEqual(items);
      expect(internals.applySort(items, "amount", "asc")).toStrictEqual(items);
    });

    it("ordena asc e desc", () => {
      const items = [
        new StubEntity({ name: "b", amount: 5 }),
        new StubEntity({ name: "a", amount: 5 }),
        new StubEntity({ name: "c", amount: 5 }),
      ];

      expect(internals.applySort(items, "name", "asc")).toStrictEqual([
        items[1],
        items[0],
        items[2],
      ]);
      expect(internals.applySort(items, "name", "desc")).toStrictEqual([
        items[2],
        items[0],
        items[1],
      ]);
    });

    it("não muta o array recebido", () => {
      const items = [
        new StubEntity({ name: "b", amount: 5 }),
        new StubEntity({ name: "a", amount: 5 }),
      ];
      const original = [...items];

      internals.applySort(items, "name", "asc");

      expect(items).toStrictEqual(original);
    });
  });

  describe("applyPaginate", () => {
    it("pagina", () => {
      const items = ["a", "b", "c", "d", "e"].map(
        (name) => new StubEntity({ name, amount: 5 }),
      );

      expect(internals.applyPaginate(items, 1, 2)).toStrictEqual([
        items[0],
        items[1],
      ]);
      expect(internals.applyPaginate(items, 2, 2)).toStrictEqual([
        items[2],
        items[3],
      ]);
      expect(internals.applyPaginate(items, 3, 2)).toStrictEqual([items[4]]);
      expect(internals.applyPaginate(items, 4, 2)).toStrictEqual([]);
    });
  });

  describe("search", () => {
    it("aplica só paginação quando os demais params são nulos", async () => {
      const entity = new StubEntity({ name: "a", amount: 5 });
      repository.items = Array(16).fill(entity);

      const result = await repository.search(new SearchParams());

      expect(result).toStrictEqual(
        new SearchResult({
          items: Array(15).fill(entity),
          total: 16,
          current_page: 1,
          per_page: 15,
        }),
      );
    });

    it("aplica paginação e filtro", async () => {
      const items = [
        new StubEntity({ name: "test", amount: 5 }),
        new StubEntity({ name: "a", amount: 5 }),
        new StubEntity({ name: "TEST", amount: 5 }),
        new StubEntity({ name: "TeSt", amount: 5 }),
      ];
      repository.items = items;

      expect(
        await repository.search(
          new SearchParams({ page: 1, per_page: 2, filter: "TEST" }),
        ),
      ).toStrictEqual(
        new SearchResult({
          items: [at(items, 0), at(items, 2)],
          total: 3,
          current_page: 1,
          per_page: 2,
        }),
      );

      expect(
        await repository.search(
          new SearchParams({ page: 2, per_page: 2, filter: "TEST" }),
        ),
      ).toStrictEqual(
        new SearchResult({
          items: [at(items, 3)],
          total: 3,
          current_page: 2,
          per_page: 2,
        }),
      );
    });

    describe("aplica paginação e ordenação", () => {
      const items = ["b", "a", "d", "e", "c"].map(
        (name) => new StubEntity({ name, amount: 5 }),
      );

      beforeEach(() => {
        repository.items = items;
      });

      test.each([
        {
          label: "página 1 asc",
          params: new SearchParams({ page: 1, per_page: 2, sort: "name" }),
          expected: [at(items, 1), at(items, 0)],
          current_page: 1,
        },
        {
          label: "página 2 asc",
          params: new SearchParams({ page: 2, per_page: 2, sort: "name" }),
          expected: [at(items, 4), at(items, 2)],
          current_page: 2,
        },
        {
          label: "página 1 desc",
          params: new SearchParams({
            page: 1,
            per_page: 2,
            sort: "name",
            sort_dir: "desc",
          }),
          expected: [at(items, 3), at(items, 2)],
          current_page: 1,
        },
        {
          label: "página 2 desc",
          params: new SearchParams({
            page: 2,
            per_page: 2,
            sort: "name",
            sort_dir: "desc",
          }),
          expected: [at(items, 4), at(items, 0)],
          current_page: 2,
        },
      ])("$label", async ({ params, expected, current_page }) => {
        expect(await repository.search(params)).toStrictEqual(
          new SearchResult({
            items: expected,
            total: 5,
            current_page,
            per_page: 2,
          }),
        );
      });
    });

    it("combina filtro, ordenação e paginação", async () => {
      const items = [
        new StubEntity({ name: "test", amount: 5 }),
        new StubEntity({ name: "a", amount: 5 }),
        new StubEntity({ name: "TEST", amount: 5 }),
        new StubEntity({ name: "e", amount: 5 }),
        new StubEntity({ name: "TeSt", amount: 5 }),
      ];
      repository.items = items;

      expect(
        await repository.search(
          new SearchParams({
            page: 1,
            per_page: 2,
            sort: "name",
            filter: "TEST",
          }),
        ),
      ).toStrictEqual(
        new SearchResult({
          items: [at(items, 2), at(items, 4)],
          total: 3,
          current_page: 1,
          per_page: 2,
        }),
      );

      expect(
        await repository.search(
          new SearchParams({
            page: 2,
            per_page: 2,
            sort: "name",
            filter: "TEST",
          }),
        ),
      ).toStrictEqual(
        new SearchResult({
          items: [at(items, 0)],
          total: 3,
          current_page: 2,
          per_page: 2,
        }),
      );
    });
  });
});
