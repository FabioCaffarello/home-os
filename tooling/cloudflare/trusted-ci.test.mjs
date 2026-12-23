import { describe, expect, it } from "vitest";
import { assertTrustedRevision, validateTrustedRun } from "./trusted-ci.mjs";

const sha = "a".repeat(40);
const good = {
  run: {
    repository: { full_name: "example/home-os" },
    head_repository: { full_name: "example/home-os" },
    head_branch: "main",
    event: "push",
    conclusion: "success",
    head_sha: sha,
    path: ".github/workflows/ci.yml",
  },
  verifyCheck: { name: "verify", head_sha: sha, conclusion: "success" },
  repository: "example/home-os",
  expectedSha: sha,
  currentMainSha: sha,
};

describe("trusted production CI eligibility", () => {
  it("accepts only successful verify evidence for the exact current main SHA", () => {
    expect(validateTrustedRun(good)).toBe(sha);
  });

  it.each([
    ["untrusted event", { run: { ...good.run, event: "pull_request" } }],
    ["wrong branch", { run: { ...good.run, head_branch: "feature" } }],
    [
      "wrong repository",
      { run: { ...good.run, repository: { full_name: "fork/home-os" } } },
    ],
    ["failed CI", { run: { ...good.run, conclusion: "failure" } }],
    [
      "different workflow",
      { run: { ...good.run, path: ".github/workflows/release.yml" } },
    ],
    ["stale main SHA", { currentMainSha: "b".repeat(40) }],
    ["missing required check", { verifyCheck: undefined }],
    [
      "failed required check",
      { verifyCheck: { ...good.verifyCheck, conclusion: "failure" } },
    ],
    [
      "mismatched check SHA",
      { verifyCheck: { ...good.verifyCheck, head_sha: "b".repeat(40) } },
    ],
    ["invalid SHA", { expectedSha: "main" }],
  ])("rejects %s", (_label, override) => {
    expect(() => validateTrustedRun({ ...good, ...override })).toThrow();
  });

  it("binds deploy-time freshness to the exact CI run returned by GitHub", () => {
    const trusted = { sha, runId: "51397573625" };
    expect(assertTrustedRevision(trusted, sha, "51397573625")).toBe(true);
    expect(() =>
      assertTrustedRevision(trusted, "b".repeat(40), "51397573625"),
    ).toThrow();
    expect(() => assertTrustedRevision(trusted, sha, "51397573626")).toThrow();
  });
});
