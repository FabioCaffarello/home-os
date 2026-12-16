# Development

Install with `make install`; enable hooks with `make hooks`. Use Node 24 and pnpm 10. `make check` runs formatting, lint, typecheck, architecture checks, migration snapshot validation, unit/runtime tests and builds. `make ci` adds PostgreSQL integration tests, Playwright and dependency audit.

`make db-up` starts local PostgreSQL 18 and ensures separate `home_os_local` and `home_os_f0_test` databases. `make dev` runs the Worker against local PostgreSQL and R2 emulation; `make dev-ui` runs Vite alone. Never point automated tests at a database with valuable data.

Use `pnpm typecheck` to validate the separate test, browser, Worker and Node administration projects. `make architecture` checks dependency rules, transitive runtime boundaries, declared workspace dependencies and package exports. `pnpm db:generate` creates a new migration from the Drizzle schema; review SQL, journal and snapshot before applying it. Never edit an applied migration or run migrations at startup, build or request time.

`make test` exercises pure logic and Worker runtime behavior. `make test-integration` uses only the dedicated test database and creates uniquely named temporary databases or objects that it removes. `make test-e2e` runs Playwright; install Chromium with `pnpm exec playwright install chromium` when needed. Local emulation does not prove remote provider behavior.

`make secret-scan` checks local Git changes with Gitleaks and redacts scanner output. Pull request CI scans the submitted commit range. Investigate a finding without printing secret values; confirmed exposure requires a separate revoke/rotation plan.

For authenticated local UI/Worker work, copy `apps/web/.env.example` to `apps/web/.env` and `apps/web/.dev.vars.example` to `apps/web/.dev.vars`, then use Clerk development-instance keys. These files are ignored. Vite's `VITE_*` key is public; the Worker secret is never copied into the browser environment.

Production status commands are read-only. Production writes, account provisioning, migrations, runtime grants and deploys require explicit target-specific authorization and provider verification. Local setup, checks and CI must not need Neon, Clerk, Jira or Cloudflare production credentials. The Jira MCP is the primary Jira interface; repository tooling does not duplicate it.

Environment files are data, not shell scripts. Keep local secrets in ignored files with restrictive permissions. Never copy production secrets to the browser, a build artifact, Jira, issue comments or logs. Commit messages use Conventional Commits and include the relevant Jira key in the body when work is issue-backed.
