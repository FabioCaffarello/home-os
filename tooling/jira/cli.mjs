import {
  JiraClient,
  JiraError,
  loadJiraConfig,
  renderJiraResult,
} from "./client.mjs";

const [command, ...args] = process.argv.slice(2);
const json = args.includes("--json");
const positional = args.filter((arg) => arg !== "--json");

try {
  if (!command || !["inspect", "model", "list", "item"].includes(command)) {
    throw new JiraError(
      "usage",
      "Usage: jira inspect|model|list|item KAN-<number> [--json]",
      2,
    );
  }
  if (
    (command === "item" && positional.length !== 1) ||
    (command !== "item" && positional.length !== 0)
  ) {
    throw new JiraError(
      "usage",
      "Usage: jira inspect|model|list|item KAN-<number> [--json]",
      2,
    );
  }
  const client = new JiraClient(loadJiraConfig());
  const result =
    command === "inspect"
      ? await client.inspect()
      : command === "model"
        ? await client.model()
        : command === "list"
          ? await client.list()
          : await client.item(positional[0]);
  process.stdout.write(renderJiraResult(result, { json }));
} catch (error) {
  const safeError =
    error instanceof JiraError
      ? error
      : new JiraError("internal", "Jira operation failed", 1);
  if (json) {
    process.stderr.write(
      `${JSON.stringify({ error: safeError.code, message: safeError.message })}\n`,
    );
  } else {
    process.stderr.write(`${safeError.code}: ${safeError.message}\n`);
  }
  process.exitCode = safeError.exitCode;
}
