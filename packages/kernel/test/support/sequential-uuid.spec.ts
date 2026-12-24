import { describe, expect, it } from "vitest";
import { Uuid } from "../../src/domain/value-objects/uuid.vo";
import { sequentialUuidGenerator } from "./sequential-uuid";

describe("sequentialUuidGenerator", () => {
  it("produces isolated deterministic valid UUID sequences", () => {
    const first = sequentialUuidGenerator();
    const second = sequentialUuidGenerator(41);
    const firstValue = first();

    expect(new Uuid(firstValue).toString()).toBe(
      "00000000-0000-4000-8000-000000000001",
    );
    expect(new Uuid(first()).toString()).toBe(
      "00000000-0000-4000-8000-000000000002",
    );
    expect(new Uuid(second()).toString()).toBe(
      "00000000-0000-4000-8000-000000000029",
    );
    expect(new Uuid(sequentialUuidGenerator()()).toString()).toBe(firstValue);
  });

  it("rejects sequence starts outside the supported UUID suffix", () => {
    expect(() => sequentialUuidGenerator(-1)).toThrow(RangeError);
    expect(() => sequentialUuidGenerator(Number.MAX_SAFE_INTEGER)).toThrow(
      RangeError,
    );
  });
});
