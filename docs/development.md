# Development

Install with `make install`, then enable commit hooks with `make hooks`. Use Node 24 and pnpm 10. `make check` runs formatting, lint, typecheck, architecture checks, migration snapshot validation, unit/runtime tests and application/Worker builds. `make ci` adds PostgreSQL integration tests, Playwright and dependency audit.

`make db-up` starts local PostgreSQL 18 and ensures separate `home_os_local` and `home_os_f0_test` databases. `make dev` and `make dev-worker` run the Worker against local PostgreSQL and R2 emulation; `make dev-ui` runs Vite alone. The local Wrangler configuration uses the Docker database, never production Hyperdrive. Never point automated tests at a database containing valuable data.

`pnpm typecheck` validates the browser, Worker, Node administration and test TypeScript projects. `make architecture` checks dependency rules, transitive runtime boundaries, declared workspace dependencies and package exports. `pnpm db:generate` creates a new migration from the Drizzle schema; review its SQL, journal and snapshot before applying it. Migrations are ordered and immutable after application. Never run them at startup, during builds or in requests.

`make test` exercises pure logic and Worker runtime behavior. `make test-integration` uses only the dedicated test database and creates uniquely named temporary databases or objects that it removes. `make test-e2e` runs Playwright; install Chromium with `pnpm exec playwright install chromium` when needed. Local emulation does not prove remote provider behavior. The persistent `home_os_local` database is separate from the test database; do not remove its volume as a routine step.

`make secret-scan` scans local Git changes with Gitleaks and redacts scanner output. CI verifies the pinned Gitleaks release checksum, runs positive and negative fixtures, and scans the pull request commit range. Investigate findings without printing secret values; a confirmed exposure requires a separate revocation and rotation plan.

For authenticated local UI/Worker work, copy `apps/web/.env.example` to `apps/web/.env` and `apps/web/.dev.vars.example` to `apps/web/.dev.vars`, then use Clerk development-instance keys. These files are ignored. Vite's `VITE_*` key is public; the Worker secret must never enter browser code, bundles or logs.

Production status commands are read-only. Production writes, account provisioning, migrations, runtime grants and deployments require explicit target-specific authorization and provider verification. Local setup, checks and CI must not need production Neon, Clerk, Jira or Cloudflare credentials. The configured Atlassian MCP is the primary Jira interface; repository tooling does not duplicate it.

Environment files are data, not shell scripts. Keep local secrets in ignored files with restrictive permissions; never copy production secrets to the browser, a build artifact, Jira, issue comments or logs. `envs/.env.dev.example` documents local values. Commit messages follow Conventional Commits and include the relevant Jira key in the body for issue-backed work.

`make zip-export` creates a validated, secret-scanned local snapshot at `zip/home-os.zip`. It contains committed `HEAD` only and refuses tracked worktree changes; untracked and ignored files are never added. The exporter excludes Git metadata, private environment files, `.neon`, dependencies, build output, caches, databases, private keys and certificates, nested archives, generated hook helpers and its output directory. It does not contact Jira, GitHub, Cloudflare or Neon. It requires `git`, `tar`, `zip`, `unzip`, `mktemp` and `gitleaks` on `PATH`.

Role provisioning integration tests use PostgreSQL 18 and create uniquely named temporary databases and roles, then remove only those objects. They exercise the provisioning SQL, NOLOGIN defaults, migrator and runtime connections without contacting Neon. `make neon-roles-plan` prints the role/grant contract without connecting. For a persistent local manual exercise, create the dedicated `home_os_f0_roles_test` database, set `HOME_OS_ADMIN_DATABASE_URL` to that localhost database, then run `make db-roles-apply APPLY=yes` and `make db-roles-verify`. The target guard rejects other hosts, ports, databases and logins. Local role setup never stores credentials in SQL or environment files.

`make neon-verify-app-roles` performs a read-only authentication and least-privilege check. `make db-runtime-grants TARGET=production APPLY=yes` applies the reviewed runtime metadata grant only after its target and migration state pass validation; it remains a production mutation and requires explicit authorization. Remote credentials are not needed for local development, `make check` or CI.

Local PostgreSQL 18 uses the dedicated `home-os-pg18-data` volume. The previous PostgreSQL 17 volume `home-os-local_postgres_data` is preserved and must not be mounted by PostgreSQL 18.
