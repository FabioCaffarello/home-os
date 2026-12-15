import { expect, it } from "vitest";
import { isAllowedLocalMigrationTarget } from "../packages/database/src/local-target";
it("permits only explicit local development and test targets", () => {
  expect(
    isAllowedLocalMigrationTarget(
      "postgresql://home_os_local:local@127.0.0.1:55432/home_os_local",
    ),
  ).toBe(true);
  expect(
    isAllowedLocalMigrationTarget(
      "postgresql://home_os_local:local@localhost:55432/home_os_f0_test",
    ),
  ).toBe(true);
  for (const target of [
    "postgresql://owner:secret@example.invalid:55432/home_os_local",
    "postgresql://home_os_local:local@127.0.0.1:55432/home_os_local?host=example.invalid",
    "postgresql://home_os_local:local@127.0.0.1:55432/production",
    "not-a-url",
  ])
    expect(isAllowedLocalMigrationTarget(target)).toBe(false);
});
