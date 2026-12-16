import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  JiraClient,
  JiraError,
  jiraProjectKey,
  jiraSite,
  loadJiraConfig,
  renderJiraResult,
} from "../tooling/jira/client.mjs";

const config = {
  origin: jiraSite,
  email: "agent@example.test",
  token: "synthetic-token-never-print",
};

function response(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

function issue(key, fields = {}) {
  return {
    key,
    fields: {
      summary: "Synthetic issue",
      issuetype: { name: "Task" },
      status: { name: "A fazer" },
      priority: { name: "Medium" },
      ...fields,
    },
  };
}

it("loads only a private, exact-site dotenv configuration without exposing it", () => {
  const directory = mkdtempSync(join(tmpdir(), "home-os-jira-config-"));
  const path = join(directory, ".env.dev");
  try {
    writeFileSync(
      path,
      "ATLASSIAN_URL=https://homeoperation.atlassian.net\nATLASSIAN_EMAIL=person@example.test\nATLASSIAN_API_TOKEN=synthetic-secret\n",
      { mode: 0o600 },
    );
    chmodSync(path, 0o600);
    expect(loadJiraConfig(path)).toEqual({
      origin: jiraSite,
      email: "person@example.test",
      token: "synthetic-secret",
    });
    expect(() => loadJiraConfig(join(directory, "missing"))).toThrow(
      "Jira configuration is absent, invalid, or unsafe",
    );
    writeFileSync(
      path,
      "ATLASSIAN_URL=https://attacker.invalid\nATLASSIAN_EMAIL=a\nATLASSIAN_API_TOKEN=b\n",
      { mode: 0o600 },
    );
    chmodSync(path, 0o600);
    expect(() => loadJiraConfig(path)).toThrow(
      "Jira configuration is absent, invalid, or unsafe",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("inspects only the allowlisted project and returns redacted identity", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: new URL(url), options });
    if (String(url).endsWith("/myself"))
      return response({ active: true, emailAddress: "private@example.test" });
    if (String(url).includes("/project/"))
      return response({
        id: "10000",
        key: jiraProjectKey,
        name: "Home Ops",
        projectTypeKey: "software",
        style: "next-gen",
        simplified: true,
      });
    return response({
      permissions: { BROWSE_PROJECTS: { havePermission: true } },
    });
  };
  const result = await new JiraClient(config, { fetchImpl }).inspect();
  expect(result).toMatchObject({
    authenticated: true,
    project: { key: "KAN", name: "Home Ops", id: "10000" },
    permissions: { browseProject: true },
  });
  expect(JSON.stringify(result)).not.toContain("private@example.test");
  expect(calls).toHaveLength(3);
  for (const { url, options } of calls) {
    expect(url.origin).toBe(jiraSite);
    expect(options.method).toBe("GET");
    expect(options.redirect).toBe("manual");
    expect(options.headers.authorization).toMatch(/^Basic /);
  }
});

it("rejects a mismatched project and missing browse permission", async () => {
  const mismatch = new JiraClient(config, {
    fetchImpl: async (url) =>
      response(
        String(url).endsWith("/myself")
          ? { active: true }
          : String(url).includes("/project/")
            ? { id: "3", key: "OTHER", name: "Other" }
            : { permissions: { BROWSE_PROJECTS: { havePermission: true } } },
      ),
  });
  await expect(mismatch.inspect()).rejects.toMatchObject({ code: "target" });

  const forbidden = new JiraClient(config, {
    fetchImpl: async (url) =>
      response(
        String(url).endsWith("/myself")
          ? { active: true }
          : String(url).includes("/project/")
            ? { id: "10000", key: "KAN", name: "Home Ops" }
            : { permissions: { BROWSE_PROJECTS: { havePermission: false } } },
      ),
  });
  await expect(forbidden.inspect()).rejects.toMatchObject({
    code: "authorization",
  });
});

it("inspects only KAN work types, statuses, and project-scoped workflows", async () => {
  const requests = [];
  const client = new JiraClient(config, {
    fetchImpl: async (url, options) => {
      const parsed = new URL(url);
      requests.push({ parsed, options });
      if (options.method === "POST")
        return response({
          statuses: [
            { id: "10000", statusReference: "10000", name: "A fazer" },
            {
              id: "10001",
              statusReference: "10001",
              name: "Em andamento",
            },
          ],
          workflows: [
            {
              name: "KAN workflow",
              scope: { type: "PROJECT", project: { id: "10000" } },
              transitions: [
                {
                  name: "Start",
                  type: "DIRECTED",
                  toStatusReference: "10001",
                  links: [{ fromStatusReference: "10000" }],
                },
                {
                  name: "Any status to Ready",
                  type: "GLOBAL",
                  toStatusReference: "10000",
                  links: [],
                },
              ],
            },
          ],
        });
      if (parsed.pathname.endsWith("/issuetype/project"))
        return response([
          { id: "10001", name: "Epic", subtask: false, hierarchyLevel: 1 },
          { id: "10002", name: "Subtask", subtask: true, hierarchyLevel: -1 },
        ]);
      if (parsed.pathname.endsWith("/statuses"))
        return response([
          {
            statuses: [
              {
                id: "10000",
                name: "A fazer",
                statusCategory: { name: "To Do" },
              },
              {
                id: "10001",
                name: "Em andamento",
                statusCategory: { name: "In Progress" },
              },
            ],
          },
          {
            statuses: [
              {
                id: "10000",
                name: "A fazer",
                statusCategory: { name: "To Do" },
              },
            ],
          },
        ]);
      if (parsed.pathname.endsWith("/workflows/search"))
        return response({
          values: [
            {
              name: "KAN workflow",
              scope: { type: "PROJECT", project: { id: "10000" } },
              transitions: [],
            },
          ],
        });
      if (parsed.pathname === "/rest/agile/1.0/board")
        return response({
          total: 1,
          values: [
            {
              id: 1,
              name: "KAN board",
              type: "simple",
              location: { projectKey: "KAN" },
            },
          ],
        });
      if (parsed.pathname.endsWith("/configuration"))
        return response({
          id: 1,
          columnConfig: {
            columns: [
              { name: "A fazer", statuses: [{ id: "10000" }] },
              { name: "Em andamento", statuses: [{ id: "10001" }] },
            ],
          },
        });
      return response({
        id: "10000",
        key: "KAN",
        name: "Home Ops",
        simplified: true,
      });
    },
  });
  const result = await client.model();
  expect(result.issueTypes).toHaveLength(2);
  expect(result.statuses).toHaveLength(2);
  expect(result.board).toEqual({
    id: 1,
    name: "KAN board",
    type: "simple",
    columns: [
      { name: "A fazer", statuses: [{ id: "10000", name: "A fazer" }] },
      {
        name: "Em andamento",
        statuses: [{ id: "10001", name: "Em andamento" }],
      },
    ],
  });
  expect(result.workflows).toEqual([
    {
      name: "KAN workflow",
      scope: "project",
      transitions: [
        {
          name: "Start",
          type: "DIRECTED",
          fromStatuses: ["A fazer"],
          toStatus: "Em andamento",
        },
        {
          name: "Any status to Ready",
          type: "GLOBAL",
          fromStatuses: ["*"],
          toStatus: "A fazer",
        },
      ],
    },
  ]);
  expect(requests).toHaveLength(7);
  const workflowRead = requests.find(
    ({ options }) => options.method === "POST",
  );
  expect(workflowRead.parsed.pathname).toBe("/rest/api/3/workflows");
  expect(JSON.parse(workflowRead.options.body)).toEqual({
    projectAndIssueTypes: [
      { projectId: "10000", issueTypeId: "10001" },
      { projectId: "10000", issueTypeId: "10002" },
    ],
    workflowIds: [],
    workflowNames: [],
  });
  expect(
    requests
      .find(({ parsed }) => parsed.pathname.endsWith("/workflows/search"))
      .parsed.searchParams.get("projectId"),
  ).toBe("10000");
  const boardList = requests.find(
    ({ parsed }) => parsed.pathname === "/rest/agile/1.0/board",
  );
  expect(boardList.parsed.searchParams.get("projectKeyOrId")).toBe("KAN");
  expect(boardList.options.method).toBe("GET");
});

it("rejects a workflow model containing another project's workflow", async () => {
  const client = new JiraClient(config, {
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/issuetype/project")) return response([]);
      if (parsed.pathname.endsWith("/statuses")) return response([]);
      if (parsed.pathname.endsWith("/workflows/search"))
        return response({
          values: [{ scope: { type: "PROJECT", project: { id: "other" } } }],
        });
      if (parsed.pathname === "/rest/agile/1.0/board")
        return response({
          total: 1,
          values: [
            {
              id: 1,
              name: "KAN board",
              type: "simple",
              location: { projectKey: "KAN" },
            },
          ],
        });
      if (parsed.pathname.endsWith("/configuration"))
        return response({ id: 1, columnConfig: { columns: [] } });
      return response({ id: "10000", key: "KAN", name: "Home Ops" });
    },
  });
  await expect(client.model()).rejects.toMatchObject({ code: "target" });
});

it("lists a bounded projection across Jira search pages", async () => {
  const pages = [];
  const client = new JiraClient(config, {
    fetchImpl: async (url) => {
      const parsed = new URL(url);
      pages.push(parsed);
      const token = parsed.searchParams.get("nextPageToken");
      return token
        ? response({ issues: [issue("KAN-2")], isLast: true })
        : response({
            issues: [issue("KAN-1", { parent: { key: "KAN-9" } })],
            nextPageToken: "opaque-next-page",
            isLast: false,
          });
    },
  });
  const result = await client.list();
  expect(result).toHaveLength(2);
  expect(result[0].parent).toBe("KAN-9");
  expect(pages).toHaveLength(2);
  expect(pages[0].searchParams.get("jql")).toContain("project = KAN");
  expect(pages[0].searchParams.get("fields")).toBe(
    "summary,issuetype,status,priority,parent",
  );
  expect(pages[1].searchParams.get("nextPageToken")).toBe("opaque-next-page");
  expect(renderJiraResult(result)).toContain("KAN-1");
});

it("fails explicitly when pagination exceeds its cap", async () => {
  const client = new JiraClient(config, {
    fetchImpl: async () =>
      response({ issues: [], nextPageToken: "next", isLast: false }),
  });
  await expect(client.list()).rejects.toMatchObject({
    code: "pagination_limit",
  });
});

it("does not accept a response that claims another page without a cursor", async () => {
  const client = new JiraClient(config, {
    fetchImpl: async () => response({ issues: [], isLast: false }),
  });
  await expect(client.list()).rejects.toMatchObject({
    code: "provider",
    message: "Jira pagination response was incomplete",
  });
});

it("reads only one KAN issue and projects parent and linked blockers", async () => {
  let requested;
  const client = new JiraClient(config, {
    fetchImpl: async (url) => {
      requested = new URL(url);
      return response({
        ...issue("KAN-7", {
          parent: { key: "KAN-1" },
          description: "Do not load descriptions into this projection",
          issuelinks: [
            {
              type: { name: "Blocks" },
              inwardIssue: { key: "KAN-8" },
            },
          ],
        }),
      });
    },
  });
  const result = await client.item("KAN-7");
  expect(result).toMatchObject({
    key: "KAN-7",
    parent: "KAN-1",
    dependencies: [{ type: "Blocks", direction: "inward", key: "KAN-8" }],
  });
  expect(requested.pathname).toBe("/rest/api/3/issue/KAN-7");
  expect(requested.searchParams.get("fields")).not.toContain("description");
  await expect(client.item("OTHER-7")).rejects.toMatchObject({ code: "input" });
});

it.each([
  [401, "authentication"],
  [403, "authorization"],
  [404, "not_found"],
  [409, "conflict"],
  [429, "rate_limit"],
  [503, "provider"],
])(
  "classifies HTTP %i without returning provider response content",
  async (status, code) => {
    const client = new JiraClient(config, {
      fetchImpl: async () =>
        new Response("synthetic-secret provider response", { status }),
    });
    await expect(client.get("/rest/api/3/myself")).rejects.toMatchObject({
      code,
    });
  },
);

it("rejects redirects and sanitizes transport errors", async () => {
  const redirect = new JiraClient(config, {
    fetchImpl: async () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://attacker.invalid/" },
      }),
  });
  await expect(redirect.get("/rest/api/3/myself")).rejects.toMatchObject({
    code: "transport",
    message: "Jira redirect refused",
  });

  const failure = new JiraClient(config, {
    fetchImpl: async () => {
      throw new Error("https://homeoperation.atlassian.net?token=secret");
    },
  });
  await expect(failure.get("/rest/api/3/myself")).rejects.toMatchObject({
    code: "transport",
    message: "Jira request failed or timed out",
  });
});

it("keeps machine-readable output stable and excludes credentials", () => {
  const output = renderJiraResult({ ok: true }, { json: true });
  expect(JSON.parse(output)).toEqual({ ok: true });
  expect(output).not.toContain(config.token);
  expect(
    () => new JiraClient({ ...config, origin: "https://attacker.invalid" }),
  ).toThrow(JiraError);
});
