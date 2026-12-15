import { spawnSync } from "node:child_process";
import {
  loadConfig,
  present,
  runtimeDatabaseHost,
} from "../cloudflare/config.mjs";
const repo = "FabioCaffarello/home-os";
const environment = "production";
const secretNames = [
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_INFRA_READ_TOKEN",
  "CF_ACCESS_CLIENT_ID",
  "CF_ACCESS_CLIENT_SECRET",
];
const variableNames = [
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_WORKER_NAME",
  "HOME_OS_ENV",
  "HOME_OS_PUBLIC_URL",
  "HOME_OS_WORKERS_DEV_URL",
  "HOME_OS_NEON_ENDPOINT_HOST",
  "CLOUDFLARE_HYPERDRIVE_ID",
  "CLOUDFLARE_R2_BUCKET_NAME",
];
const args = process.argv.slice(2);
const [mode, target, env] = args;
const onlyIndex = args.indexOf("--only");
const onlyNames =
  onlyIndex === -1
    ? null
    : (args[onlyIndex + 1] ?? "").split(",").filter(Boolean);
const replaceSecrets = args.includes("--replace-secrets");
const replaceableSecrets = new Set([
  "CF_ACCESS_CLIENT_ID",
  "CF_ACCESS_CLIENT_SECRET",
]);
const allowedNames = new Set([...secretNames, ...variableNames]);
if (
  !["plan", "sync", "status"].includes(mode) ||
  target !== repo ||
  env !== environment ||
  (mode === "sync" && args[3] !== "--apply") ||
  (onlyIndex !== -1 &&
    (mode !== "sync" ||
      !onlyNames?.length ||
      onlyNames.some((name) => !allowedNames.has(name))))
) {
  console.error(
    "Usage: sync.mjs plan|status|sync FabioCaffarello/home-os production [--apply --only NAME,NAME for sync]",
  );
  process.exit(2);
}
if (
  replaceSecrets &&
  (mode !== "sync" ||
    !onlyNames?.length ||
    onlyNames.some((name) => !replaceableSecrets.has(name)))
) {
  console.error(
    "Secret replacement is limited to selected Cloudflare Access credentials",
  );
  process.exit(2);
}
try {
  const config = loadConfig();
  config.HOME_OS_NEON_ENDPOINT_HOST ??= runtimeDatabaseHost(config);
  if (config.HOME_OS_ENV && config.HOME_OS_ENV !== "production")
    throw new Error("Unexpected environment");
  if (
    config.CLOUDFLARE_WORKER_NAME &&
    config.CLOUDFLARE_WORKER_NAME !== "home-os"
  )
    throw new Error("Unexpected Worker target");
  const missingSelected = (onlyNames ?? []).filter(
    (name) => !present(config[name]),
  );
  if (mode === "sync" && missingSelected.length)
    throw new Error(
      `Selected configuration is absent or invalid: ${missingSelected.join(", ")}`,
    );
  console.log(`Repository: ${repo}\nEnvironment: ${environment}`);
  if (mode === "plan") {
    for (const [label, names] of [
      ["Secret", secretNames],
      ["Variable", variableNames],
    ])
      for (const name of names)
        console.log(
          `${label} ${name}: ${present(config[name]) ? "CANDIDATE" : "ABSENT"}`,
        );
    console.log("Remote mutations: none");
  } else if (mode === "status") {
    for (const kind of ["secret", "variable"]) {
      const result = spawnSync(
        "gh",
        [
          kind,
          "list",
          "--repo",
          repo,
          "--env",
          environment,
          "--json",
          kind === "secret" ? "name" : "name,value",
        ],
        { encoding: "utf8" },
      );
      if (result.status !== 0)
        throw new Error(
          `Could not list ${kind} names; environment or permissions may be missing`,
        );
      let existing;
      try {
        existing = JSON.parse(result.stdout || "[]");
      } catch {
        throw new Error(`Could not parse ${kind} status`);
      }
      const entries = new Map(existing.map((entry) => [entry.name, entry]));
      for (const name of kind === "secret" ? secretNames : variableNames) {
        const entry = entries.get(name);
        const state = !entry
          ? "ABSENT"
          : kind === "secret"
            ? "CONFIGURED"
            : !present(config[name])
              ? "CONFIGURED (local value unavailable)"
              : entry.value === config[name]
                ? "MATCHES LOCAL CONFIGURATION"
                : "DIFFERS FROM LOCAL CONFIGURATION";
        console.log(`${kind} ${name}: ${state}`);
      }
    }
    console.log("Secret values are not verified.");
  } else {
    if (!present(config.CLOUDFLARE_API_TOKEN))
      throw new Error("Required API token absent");
    const endpoint = `repos/${repo}/environments/${environment}`;
    const check = spawnSync("gh", ["api", endpoint], { encoding: "utf8" });
    if (check.status !== 0) {
      if (!check.stderr.includes("HTTP 404"))
        throw new Error("Unable to verify environment; no changes made");
      const create = spawnSync("gh", ["api", "--method", "PUT", endpoint], {
        encoding: "utf8",
        stdio: "ignore",
      });
      if (create.status !== 0)
        throw new Error("Environment creation failed; no values synchronized");
      console.log("Environment: CREATED (protection not verified)");
    }
    const selected = (names) =>
      (onlyNames
        ? names.filter((name) => onlyNames.includes(name))
        : names
      ).filter((name) => present(config[name]));
    const listed = (kind) => {
      const result = spawnSync(
        "gh",
        [
          kind,
          "list",
          "--repo",
          repo,
          "--env",
          environment,
          "--json",
          kind === "secret" ? "name" : "name,value",
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
      if (result.status !== 0)
        throw new Error(`Could not inspect existing ${kind} names`);
      let entries;
      try {
        entries = JSON.parse(result.stdout || "[]");
      } catch {
        throw new Error(`Could not parse existing ${kind} names`);
      }
      return new Map(entries.map((entry) => [entry.name, entry.value]));
    };
    const existing = {
      secret: listed("secret"),
      variable: listed("variable"),
    };
    for (const [kind, names] of [
      ["secret", secretNames],
      ["variable", variableNames],
    ])
      for (const name of selected(names)) {
        if (kind === "secret" && existing.secret.has(name)) {
          if (!replaceSecrets) {
            console.log(`${kind} ${name}: PRESERVED (already configured)`);
            continue;
          }
        }
        if (
          kind === "variable" &&
          existing.variable.get(name) === config[name]
        ) {
          console.log(
            `${kind} ${name}: UNCHANGED (matches local configuration)`,
          );
          continue;
        }
        const result = spawnSync(
          "gh",
          [kind, "set", name, "--repo", repo, "--env", environment],
          {
            input: config[name],
            encoding: "utf8",
            stdio: ["pipe", "ignore", "ignore"],
          },
        );
        if (result.status !== 0)
          throw new Error(
            `Synchronization failed at ${kind} ${name}; earlier changes may have succeeded`,
          );
        console.log(`${kind} ${name}: SET`);
      }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Operation failed");
  process.exitCode = 1;
}
