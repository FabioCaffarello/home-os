import { describe, expect, it, test } from "vitest";

import { SearchResult } from "../../../../../src/shared/domain/repository/search-result";

describe("SearchResult", () => {
  test("toJSON expõe os campos de paginação", () => {
    const result = new SearchResult({
      items: ["entity1", "entity2"] as never,
      total: 4,
      current_page: 1,
      per_page: 2,
    });

    expect(result.toJSON()).toStrictEqual({
      items: ["entity1", "entity2"],
      total: 4,
      current_page: 1,
      per_page: 2,
      last_page: 2,
    });
  });

  test("toJSON(true) serializa as entidades", () => {
    const entity = { toJSON: () => ({ id: 1 }) } as never;
    const result = new SearchResult({
      items: [entity],
      total: 1,
      current_page: 1,
      per_page: 15,
    });

    expect(result.toJSON(true).items).toStrictEqual([{ id: 1 }]);
  });

  it("last_page = 1 quando per_page é maior que total", () => {
    const result = new SearchResult({
      items: [] as never,
      total: 4,
      current_page: 1,
      per_page: 15,
    });

    expect(result.last_page).toBe(1);
  });

  test("last_page arredonda para cima quando total não é múltiplo de per_page", () => {
    const result = new SearchResult({
      items: [] as never,
      total: 101,
      current_page: 1,
      per_page: 20,
    });

    expect(result.last_page).toBe(6);
  });
});
