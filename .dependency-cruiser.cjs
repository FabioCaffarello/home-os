module.exports = {
  forbidden: [
    { name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
    {
      name: "browser-no-server",
      severity: "error",
      from: { path: "^apps/web/src/client/" },
      to: { path: "^(packages/(core|kernel|database|object-storage)/|node:)" },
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
      to: { path: "^(apps/|packages/(core|database|object-storage)/|node:)" },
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
      to: { path: "^(apps/|packages/(database|object-storage)/|node:)" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.json" },
  },
};
