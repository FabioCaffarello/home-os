import { spawnSync } from "node:child_process";
import { resolve, sep } from "node:path";

const targets = {
  ui: {
    label: "Next.js dev server",
    port: 3000,
    command:
      /(?:^|\/)next(?:\/dist\/bin\/next)? dev --hostname localhost(?:\s|$)/,
  },
  worker: {
    label: "local Worker dev server",
    port: 8787,
    command:
      /wrangler\/wrangler-dist\/cli\.js dev --local --ip 127\.0\.0\.1 --config apps\/web\/wrangler\.local\.jsonc(?:\s|$)/,
  },
};

function commandOutput(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

function listenerPids(port) {
  const output = commandOutput("lsof", [
    "-nP",
    "-t",
    `-iTCP:${port}`,
    "-sTCP:LISTEN",
  ]);
  return [
    ...new Set(output.split(/\s+/).filter((value) => /^\d+$/.test(value))),
  ];
}

function processDetails(pid) {
  const output = commandOutput("ps", [
    "-o",
    "pid=,ppid=,pgid=,command=",
    "-p",
    pid,
  ]);
  const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(output);
  if (!match) return null;
  return {
    pid: match[1],
    parentPid: match[2],
    groupId: Number(match[3]),
    command: match[4],
  };
}

function processCwd(pid) {
  const output = commandOutput("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"]);
  return output
    .split(/\r?\n/)
    .find((line) => line.startsWith("n"))
    ?.slice(1);
}

function isWithinRepository(path, root) {
  return path === root || path?.startsWith(`${root}${sep}`);
}

function findOwnedGroup(listenerPid, target, root) {
  const visited = new Set();
  let currentPid = listenerPid;

  while (currentPid && currentPid !== "1" && !visited.has(currentPid)) {
    visited.add(currentPid);
    const process = processDetails(currentPid);
    if (!process) return null;
    const cwd = processCwd(process.pid);
    if (
      target.command.test(process.command) &&
      isWithinRepository(cwd, root) &&
      process.groupId > 1
    ) {
      return process.groupId;
    }
    currentPid = process.parentPid;
  }

  return null;
}

function groupStillListens(groupId, port) {
  return listenerPids(port).some(
    (pid) => processDetails(pid)?.groupId === groupId,
  );
}

const requested = process.argv[2];
if (!targets[requested]) {
  console.error("Usage: node tooling/dev/stop.mjs <ui|worker>");
  process.exit(2);
}

const target = targets[requested];
const root = resolve(process.cwd());
const listeners = listenerPids(target.port);
if (listeners.length === 0) {
  console.log(`No ${target.label} is listening on port ${target.port}.`);
  process.exit(0);
}

const groups = new Set(
  listeners
    .map((pid) => findOwnedGroup(pid, target, root))
    .filter((groupId) => groupId !== null),
);
if (groups.size === 0) {
  console.log(
    `Port ${target.port} is in use outside this Home OS checkout; left it untouched.`,
  );
  process.exit(0);
}

for (const groupId of groups) {
  try {
    process.kill(-groupId, "SIGTERM");
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

const deadline = Date.now() + 3000;
while ([...groups].some((groupId) => groupStillListens(groupId, target.port))) {
  if (Date.now() >= deadline) {
    console.error(
      `${target.label} still has a listener on port ${target.port} after SIGTERM.`,
    );
    process.exit(1);
  }
  await new Promise((done) => setTimeout(done, 100));
}

console.log(`Stopped the Home OS ${target.label} on port ${target.port}.`);
