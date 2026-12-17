import { expect, it } from "vitest";
import { Entity, InvalidUuidError, Uuid } from "../packages/kernel/src/index";
import type { Result } from "../packages/kernel/src/index";
function unwrap(result: Result<number, string>): number | string {
  return result.ok ? result.value : result.error;
}
it("allows explicit handling of outcomes", () => {
  expect(unwrap({ ok: false, error: "invalid" })).toBe("invalid");
  expect(unwrap({ ok: true, value: 7 })).toBe(7);
});

it("preserves identity equality and rejects invalid identifiers", () => {
  class Account extends Entity<Uuid> {
    constructor(id: Uuid) {
      super(id);
    }

    toJSON(): unknown {
      return { id: this.id.toString() };
    }
  }
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const account = new Account(new Uuid(id));
  expect(account.equals(new Account(new Uuid(id)))).toBe(true);
  expect(account.equals(null)).toBe(false);
  expect(() => new Uuid("invalid")).toThrow(InvalidUuidError);
});
