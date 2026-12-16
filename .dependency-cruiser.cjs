module.exports = {
  forbidden: [
    { name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
    {
      name: "kernel-is-pure",
      severity: "error",
      from: { path: "^packages/kernel/src/" },
      to: {
        pathNot:
          "^(packages/kernel/|node_modules/\\.pnpm/(decimal\\.js-light|eventemitter2|zod)@)",
      },
    },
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
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.json" },
  },
};
