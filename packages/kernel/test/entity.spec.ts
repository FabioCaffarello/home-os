import { describe, expect, it } from "vitest";
import { Entity, Uuid } from "../src";

class TestEntity extends Entity<Uuid> {
  constructor(id: Uuid) {
    super(id);
  }
}

class OtherEntity extends Entity<Uuid> {
  constructor(id: Uuid) {
    super(id);
  }
}

describe("Entity", () => {
  it("uses type and identity for equality", () => {
    const id = new Uuid("123e4567-e89b-42d3-a456-426614174000");
    const sameId = new Uuid("123e4567-e89b-42d3-a456-426614174000");
    const otherId = new Uuid("123e4567-e89b-42d3-a456-426614174001");

    expect(new TestEntity(id).equals(new TestEntity(sameId))).toBe(true);
    expect(new TestEntity(id).equals(new TestEntity(otherId))).toBe(false);
    expect(new TestEntity(id).equals(new OtherEntity(id))).toBe(false);
    expect(new TestEntity(id).equals(null)).toBe(false);
  });
});
