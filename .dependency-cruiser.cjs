module.exports = {
  forbidden: [
    { name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
    {
      name: "browser-no-server",
      severity: "error",
      from: { path: "^apps/web/src/client/" },
      to: {
        path: "^(packages/(core|kernel|database|object-storage|persistence-postgres)/|node:)",
      },
    },
    {
      name: "no-cross-app-imports",
      severity: "error",
      from: { path: "^apps/([^/]+)/" },
      to: { path: "^apps/(?!$1/)" },
    },
    {
      name: "kernel-independent-of-application",
      severity: "error",
      from: { path: "^packages/kernel/src/" },
      to: {
        path: "^(apps/|packages/(core|database|object-storage|persistence-postgres)/|node:)",
      },
    },
    {
      name: "kernel-inner-layers-no-infrastructure",
      severity: "error",
      from: {
        path: "^packages/kernel/src/(domain|application)/",
        pathNot: "\\.(spec|test)\\.",
      },
      to: { path: "^packages/kernel/src/infra/" },
    },
    {
      name: "core-independent-of-runtime-adapters",
      severity: "error",
      from: { path: "^packages/core/src/" },
      to: {
        path: "^(apps/|packages/(database|object-storage|persistence-postgres)/|node:)",
      },
    },
    {
      name: "database-independent-of-business-domains",
      severity: "error",
      from: { path: "^packages/database/src/" },
      to: { path: "^packages/(core|persistence-postgres)/" },
    },
    {
      name: "postgres-adapters-independent-of-web-composition",
      severity: "error",
      from: { path: "^packages/persistence-postgres/src/" },
      to: { path: "^apps/web/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.json" },
  },
};
