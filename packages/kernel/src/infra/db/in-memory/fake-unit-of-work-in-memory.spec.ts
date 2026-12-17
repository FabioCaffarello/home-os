import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { AggregateRoot } from "../../../domain/aggregate-root";
import { Uuid } from "../../../domain/value-objects/uuid.vo";
import { UnitOfWorkFakeInMemory } from "./fake-unit-of-work-in-memory";

class StubAggregateRoot extends AggregateRoot<Uuid> {
  toJSON(): unknown {
    return { id: this.id.toString() };
  }

  constructor() {
    super(Uuid.generate(randomUUID));
  }
}

describe("UnitOfWorkFakeInMemory", () => {
  it.each(["commit", "rollback"] as const)(
    "clears aggregate tracking after %s",
    async (finish) => {
      const uow = new UnitOfWorkFakeInMemory();
      const aggregate = new StubAggregateRoot();
      uow.addAggregateRoot(aggregate);

      await uow[finish]();

      expect(uow.getAggregateRoots()).toEqual([]);
    },
  );
});
