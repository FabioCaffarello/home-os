import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("./verify-required-jobs.sh", import.meta.url),
);

function run(results = {}) {
  return spawnSync("sh", [script], {
    encoding: "utf8",
    env: { ...process.env, ...results },
  });
}

const allSuccessful = {
  QUALITY_RESULT: "success",
  WORKER_E2E_RESULT: "success",
  POSTGRES_INTEGRATION_RESULT: "success",
};

describe("required CI job aggregation", () => {
  it("passes when all mandatory jobs succeed", () => {
    const result = run(allSuccessful);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("All mandatory CI jobs succeeded.");
  });

  it.each(["failure", "cancelled", "skipped", "unknown"])(
    "fails closed when a mandatory job is %s",
    (status) => {
      const result = run({ ...allSuccessful, WORKER_E2E_RESULT: status });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        `worker_e2e did not succeed (result: ${status})`,
      );
    },
  );

  it("fails when a required job result is missing", () => {
    const result = run({
      QUALITY_RESULT: "success",
      POSTGRES_INTEGRATION_RESULT: "success",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "worker_e2e did not succeed (result: missing)",
    );
  });
});
