import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { Entity } from "../entity";
import { Uuid } from "../value-objects/uuid.vo";
import { NotFoundError } from "./not-found.error";

class StubEntity extends Entity<Uuid> {
  constructor() {
    super(Uuid.generate(randomUUID));
  }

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
    const id = Uuid.generate(randomUUID);
    const error = new NotFoundError(id, StubEntity);

    expect(error.message).toBe(`StubEntity Not Found using ID ${id.id}`);
  });
});
