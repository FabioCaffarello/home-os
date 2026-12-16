import { describe, expect, it } from "vitest";

import { Entity } from "../../../../src/shared/domain/entity";
import { SearchResult } from "../../../../src/shared/domain/repository/search-result";
import { PaginationOutputMapper } from "../../../../src/shared/application/pagination-output";
import { freshUuid } from "../../../uuid";

class StubEntity extends Entity {
  entity_id = freshUuid();
  constructor(readonly name: string) {
    super();
  }
  toJSON(): unknown {
    return { name: this.name };
  }
}

describe("PaginationOutputMapper", () => {
  it("projeta os metadados do SearchResult sobre os itens já mapeados", () => {
    const result = new SearchResult({
      items: [new StubEntity("a"), new StubEntity("b")],
      total: 4,
      current_page: 1,
      per_page: 2,
    });

    const output = PaginationOutputMapper.toOutput(
      result.items.map((item) => item.toJSON()),
      result,
    );

    expect(output).toStrictEqual({
      items: [{ name: "a" }, { name: "b" }],
      total: 4,
      current_page: 1,
      per_page: 2,
      last_page: 2,
    });
  });
});
