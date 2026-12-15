import { expect, it } from "vitest";
import type { Result } from "../packages/kernel/src/index";
function unwrap(result: Result<number, string>): number | string {
  return result.ok ? result.value : result.error;
}
it("allows explicit handling of outcomes", () => {
  expect(unwrap({ ok: false, error: "invalid" })).toBe("invalid");
  expect(unwrap({ ok: true, value: 7 })).toBe(7);
});
