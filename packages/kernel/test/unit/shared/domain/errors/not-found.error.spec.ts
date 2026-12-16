import { describe, expect, it } from "vitest";

import { Entity } from "../../../../../src/shared/domain/entity";
import { NotFoundError } from "../../../../../src/shared/domain/errors/not-found.error";
import { freshUuid } from "../../../../uuid";

class StubEntity extends Entity {
  entity_id = freshUuid();
  toJSON(): unknown {
    return {};
  }
}

describe("NotFoundError", () => {
  it("formata um id único", () => {
    const error = new NotFoundError("abc", StubEntity);

    expect(error.name).toBe("NotFoundError");
    expect(error.message).toBe("StubEntity Not Found using ID abc");
  });

  it("formata uma lista de ids", () => {
    const error = new NotFoundError(["abc", "def"], StubEntity);

    expect(error.message).toBe("StubEntity Not Found using ID abc, def");
  });

  it("usa a representação em texto de um value object", () => {
    const id = freshUuid();
    const error = new NotFoundError(id, StubEntity);

    expect(error.message).toBe(`StubEntity Not Found using ID ${id.id}`);
  });
});
