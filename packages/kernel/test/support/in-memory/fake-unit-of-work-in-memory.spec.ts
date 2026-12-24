import { describe, expect, it } from "vitest";

import { AggregateRoot } from "../../../src/domain/aggregate-root";
import { Uuid } from "../../../src/domain/value-objects/uuid.vo";
import { sequentialUuidGenerator } from "../sequential-uuid";
import { UnitOfWorkFakeInMemory } from "./fake-unit-of-work-in-memory";

const nextUuid = sequentialUuidGenerator();

class StubAggregateRoot extends AggregateRoot<Uuid> {
  toJSON(): unknown {
    return { id: this.id.toString() };
  }

  constructor() {
    super(new Uuid(nextUuid()));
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
