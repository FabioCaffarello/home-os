import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const binary = process.env.GITLEAKS_BIN || "gitleaks";
const baseSha = process.env.BASE_SHA;
const headSha = process.env.HEAD_SHA;
const fakeToken = "ghp_" + "01234567890123456789" + "01234567890123456789";

function run(args) {
  return spawnSync(binary, args, {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
}

function assertScannerBehavior() {
  const directory = mkdtempSync(join(tmpdir(), "home-os-gitleaks-"));
  try {
    const positive = join(directory, "positive.txt");
    const negative = join(directory, "negative.txt");
    writeFileSync(positive, `token=${fakeToken}\n`);
    writeFileSync(negative, "No credential is present in this fixture.\n");
    const detected = run([
      "dir",
      "--redact=100",
      "--no-banner",
      "--no-color",
      positive,
    ]);
    const clean = run([
      "dir",
      "--redact=100",
      "--no-banner",
      "--no-color",
      negative,
    ]);
    const detectedOutput = `${detected.stdout ?? ""}${detected.stderr ?? ""}`;
    if (
      detected.error ||
      detected.status !== 1 ||
      detectedOutput.includes(fakeToken) ||
      clean.error ||
      clean.status !== 0
    ) {
      throw new Error("Gitleaks positive/negative fixture check failed");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function scan() {
  const hasBase = typeof baseSha === "string";
  const hasHead = typeof headSha === "string";
  if (hasBase !== hasHead)
    throw new Error("BASE_SHA and HEAD_SHA must be supplied together");

  const common = ["git", "--redact=100", "--no-banner", "--no-color"];
  const args =
    hasBase && hasHead
      ? [...common, "--log-opts", `--no-merges ${baseSha}..${headSha}`, "."]
      : [...common, "--pre-commit", "."];
  if (
    (hasBase && !/^[a-f0-9]{40}$/i.test(baseSha)) ||
    (hasHead && !/^[a-f0-9]{40}$/i.test(headSha))
  ) {
    throw new Error("Commit range must use full Git SHA values");
  }

  const result = run(args);
  if (result.error) throw new Error("Gitleaks could not be executed");
  if (result.status !== 0) {
    if (result.status === 1)
      throw new Error(
        "Secret scanner found a candidate; scan output is withheld from CI logs",
      );
    throw new Error(
      "Gitleaks scan failed; scan output is withheld from CI logs",
    );
  }
}

try {
  assertScannerBehavior();
  scan();
  process.stdout.write(
    "Secret scan passed; positive/negative fixtures verified.\n",
  );
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : "Secret scan failed"}\n`,
  );
  process.exitCode = 1;
}
