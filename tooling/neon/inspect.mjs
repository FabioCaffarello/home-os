import { loadConfig } from "../cloudflare/config.mjs";
import { spawnSync } from "node:child_process";
const projectId = "dark-salad-15060996";
const orgId = "org-cool-pine-50159705";
function apiKey() {
  const config = loadConfig();
  if (
    !config.NEON_API_KEY?.trim() ||
    (config.NEON_PROJECT_ID && config.NEON_PROJECT_ID !== projectId)
  )
    throw new Error("Neon credential or project target invalid");
  return config.NEON_API_KEY;
}
function query(args) {
  const result = spawnSync(
    "pnpm",
    ["exec", "neon", ...args, "--output", "json", "--no-analytics"],
    {
      encoding: "utf8",
      timeout: 20000,
      env: { ...process.env, NEON_API_KEY: apiKey() },
    },
  );
  if (result.status !== 0)
    throw new Error(
      "Neon query failed; check authentication and target permissions",
    );
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error("Unexpected Neon response format");
  }
}
try {
  const response = query(["projects", "get", projectId]);
  const project = response.project ?? response;
  if (project.id !== projectId || project.org_id !== orgId)
    throw new Error("Project or organization identity not verified");
  const result = query([
    "branches",
    "get",
    "production",
    "--project-id",
    projectId,
  ]);
  const branch = result.branch ?? result;
  if (branch.name !== "production")
    throw new Error("Branch identity not verified");
  const databasesResponse = query([
    "databases",
    "list",
    "--project-id",
    projectId,
    "--branch",
    "production",
  ]);
  const rolesResponse = query([
    "roles",
    "list",
    "--project-id",
    projectId,
    "--branch",
    "production",
  ]);
  const databases = Array.isArray(databasesResponse)
    ? databasesResponse
    : databasesResponse.databases;
  const roles = Array.isArray(rolesResponse)
    ? rolesResponse
    : rolesResponse.roles;
  if (
    !Array.isArray(databases) ||
    !Array.isArray(roles) ||
    !databases.every((item) => item.branch_id === branch.id) ||
    !roles.every((item) => item.branch_id === branch.id)
  )
    throw new Error("Database or role branch identity not verified");
  console.log(
    JSON.stringify({
      project: project.id,
      organization: project.org_id,
      name: project.name,
      region: project.region_id,
      postgresMajor: project.pg_version,
      branch: branch.name,
      databases: databases.map((item) => item.name),
      roles: roles.map((item) => item.name),
    }),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : "Inspection failed");
  process.exitCode = 1;
}
