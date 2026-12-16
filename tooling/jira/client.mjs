import { lstatSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export const jiraSite = "https://homeoperation.atlassian.net";
export const jiraProjectKey = "KAN";
const apiRoot = "/rest/api/3/";
const paginationLimit = 10;
const pageSize = 50;

export class JiraError extends Error {
  constructor(code, message, exitCode = 1) {
    super(message);
    this.name = "JiraError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

function configurationError() {
  return new JiraError(
    "configuration",
    "Jira configuration is absent, invalid, or unsafe",
    2,
  );
}

export function loadJiraConfig(path = "envs/.env.dev") {
  let source;
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) !== 0)
      throw configurationError();
    source = readFileSync(path, "utf8");
  } catch {
    throw configurationError();
  }

  const seen = new Set();
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^([A-Z][A-Z0-9_]*)\s*=/.exec(trimmed);
    if (!match || seen.has(match[1])) throw configurationError();
    seen.add(match[1]);
  }

  let values;
  try {
    values = parseEnv(source);
  } catch {
    throw configurationError();
  }

  const urlValue = values.ATLASSIAN_URL?.trim();
  const email = values.ATLASSIAN_EMAIL?.trim();
  const token = values.ATLASSIAN_API_TOKEN?.trim();
  let url;
  try {
    url = new URL(urlValue);
  } catch {
    throw configurationError();
  }
  if (
    url.origin !== jiraSite ||
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !email ||
    !token ||
    /[\r\n\0]/.test(email) ||
    /[\r\n\0]/.test(token)
  ) {
    throw configurationError();
  }
  return { origin: jiraSite, email, token };
}

function responseError(status) {
  if (status === 401)
    return new JiraError("authentication", "Jira authentication failed", 3);
  if (status === 403)
    return new JiraError("authorization", "Jira denied this read operation", 4);
  if (status === 404)
    return new JiraError("not_found", "Jira resource was not found", 5);
  if (status === 409)
    return new JiraError("conflict", "Jira reported a conflict", 6);
  if (status === 429)
    return new JiraError(
      "rate_limit",
      "Jira rate limit reached; retry later",
      7,
    );
  if (status >= 500)
    return new JiraError("provider", "Jira returned a server error", 8);
  return new JiraError(
    "provider",
    `Jira request failed with HTTP ${status}`,
    8,
  );
}

export class JiraClient {
  constructor(config, { fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
    if (
      config?.origin !== jiraSite ||
      typeof config.email !== "string" ||
      typeof config.token !== "string"
    ) {
      throw configurationError();
    }
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async get(path) {
    if (!path.startsWith(apiRoot) || path.startsWith("//"))
      throw configurationError();
    const url = new URL(path, this.config.origin);
    const authorization = Buffer.from(
      `${this.config.email}:${this.config.token}`,
      "utf8",
    ).toString("base64");
    let response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          accept: "application/json",
          authorization: `Basic ${authorization}`,
        },
      });
    } catch {
      throw new JiraError("transport", "Jira request failed or timed out", 9);
    }
    if (response.status >= 300 && response.status < 400)
      throw new JiraError("transport", "Jira redirect refused", 9);
    if (!response.ok) throw responseError(response.status);
    try {
      return await response.json();
    } catch {
      throw new JiraError("provider", "Jira response was not valid JSON", 8);
    }
  }

  async inspect() {
    const [identity, project, permissions] = await Promise.all([
      this.get("/rest/api/3/myself"),
      this.get(`/rest/api/3/project/${jiraProjectKey}`),
      this.get(
        `/rest/api/3/mypermissions?projectKey=${jiraProjectKey}&permissions=BROWSE_PROJECTS`,
      ),
    ]);
    if (identity?.active !== true)
      throw new JiraError("authentication", "Jira identity is inactive", 3);
    if (project?.key !== jiraProjectKey)
      throw new JiraError("target", "Jira project target did not match KAN", 5);
    if (permissions?.permissions?.BROWSE_PROJECTS?.havePermission !== true)
      throw new JiraError(
        "authorization",
        "Authenticated Jira user cannot browse project KAN",
        4,
      );
    return {
      authenticated: identity?.active === true,
      site: jiraSite,
      project: {
        id: String(project.id),
        key: project.key,
        name: project.name,
        projectTypeKey: project.projectTypeKey,
        style: project.style ?? null,
        simplified: project.simplified ?? null,
      },
      permissions: { browseProject: true },
    };
  }

  async list() {
    const issues = [];
    let nextPageToken;
    for (let page = 0; page < paginationLimit; page += 1) {
      const params = new URLSearchParams({
        jql: `project = ${jiraProjectKey} ORDER BY key`,
        fields: "summary,issuetype,status,priority,parent",
        maxResults: String(pageSize),
      });
      if (nextPageToken) params.set("nextPageToken", nextPageToken);
      const result = await this.get(
        `/rest/api/3/search/jql?${params.toString()}`,
      );
      if (!Array.isArray(result.issues))
        throw new JiraError("provider", "Jira search response was invalid", 8);
      issues.push(...result.issues.map(projectIssue));
      if (result.isLast === true) return issues;
      if (!result.nextPageToken) {
        if (result.isLast === false)
          throw new JiraError(
            "provider",
            "Jira pagination response was incomplete",
            8,
          );
        return issues;
      }
      nextPageToken = result.nextPageToken;
    }
    throw new JiraError(
      "pagination_limit",
      "Jira result exceeds the safe page limit; narrow the query",
      10,
    );
  }

  async item(key) {
    if (typeof key !== "string" || !/^KAN-[1-9]\d*$/.test(key))
      throw new JiraError("input", "Issue key must match KAN-<number>", 2);
    const params = new URLSearchParams({
      fields: "summary,issuetype,status,priority,parent,issuelinks",
    });
    const result = await this.get(
      `/rest/api/3/issue/${key}?${params.toString()}`,
    );
    if (result.key !== key)
      throw new JiraError("target", "Jira issue key did not match request", 5);
    return projectIssue(result);
  }
}

function projectIssue(issue) {
  const fields = issue?.fields ?? {};
  const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
  return {
    key: issue.key,
    summary: fields.summary ?? null,
    type: fields.issuetype?.name ?? null,
    status: fields.status?.name ?? null,
    priority: fields.priority?.name ?? null,
    parent: fields.parent?.key ?? null,
    dependencies: links.map((link) => ({
      type: link.type?.name ?? null,
      direction: link.inwardIssue ? "inward" : "outward",
      key: link.inwardIssue?.key ?? link.outwardIssue?.key ?? null,
    })),
  };
}

export function renderJiraResult(value, { json = false } = {}) {
  if (json) return `${JSON.stringify(value, null, 2)}\n`;
  if (Array.isArray(value)) {
    return `${value
      .map(
        (issue) =>
          `${issue.key} [${issue.status ?? "unknown"}] ${issue.type ?? "unknown"}: ${issue.summary ?? "(no summary)"}`,
      )
      .join("\n")}\n`;
  }
  return `${JSON.stringify(value, null, 2)}\n`;
}
