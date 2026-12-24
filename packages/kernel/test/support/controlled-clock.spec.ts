import { describe, expect, it } from "vitest";
import { ControlledClock } from "./controlled-clock";

describe("ControlledClock", () => {
  it("returns isolated Dates and advances by an exact duration", () => {
    const clock = new ControlledClock(new Date("2026-01-01T00:00:00.000Z"));
    const first = clock.now();
    first.setUTCFullYear(2030);

    expect(clock.now()).toEqual(new Date("2026-01-01T00:00:00.000Z"));
    expect(clock.advanceBy(1_000)).toEqual(
      new Date("2026-01-01T00:00:01.000Z"),
    );
  });

  it("rejects invalid instants and non-finite advances", () => {
    expect(() => new ControlledClock(new Date(Number.NaN))).toThrow(RangeError);
    const clock = new ControlledClock(new Date("2026-01-01T00:00:00.000Z"));
    expect(() => clock.set(new Date(Number.NaN))).toThrow(RangeError);
    expect(() => clock.advanceBy(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
