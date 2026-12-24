import { describe, expect, it } from "vitest";
import { sequentialUuidGenerator } from "../../test/support/sequential-uuid";
import { Entity } from "../domain/entity";
import { SearchResult } from "../domain/repository/search-result";
import { Uuid } from "../domain/value-objects/uuid.vo";
import { PaginationOutputMapper } from "./pagination-output";

const nextUuid = sequentialUuidGenerator();

class StubEntity extends Entity<Uuid> {
  constructor(readonly name: string) {
    super(Uuid.generate(nextUuid));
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
