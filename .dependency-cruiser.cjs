module.exports = {
  forbidden: [
    { name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
    {
      name: "browser-no-server",
      severity: "error",
      from: { path: "^apps/web/src/client/" },
      to: { path: "^(packages/(database|object-storage)/|node:)" },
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
