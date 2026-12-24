# Home OS

Home OS is a private household application. The product shell provides operator-provisioned Clerk identity, local account authorization and profile. Business domains evolve only through scoped Jira work.

## Architecture map

- `apps/web`: Next.js and OpenNext Worker; route composition, server authorization and UI.
- `packages/*`: shared domain, database and infrastructure packages. Follow `docs/architecture.md`; applications do not depend on one another, and browser code never accesses databases, secrets or authorization state.
- `tooling/`, `mk/`, `Makefile`: executable developer and operations workflows. These and source code define behavior; docs describe durable contracts.
- `docs/architecture.md`, `docs/development.md`, `docs/operations.md`, `docs/engineering-workflow.md`: architecture, local workflow, release operations and delivery ownership.

## Development workflow

- Use the repository-pinned Node and pnpm through Make. Start with `make runtime-check`; use `make doctor` for read-only diagnosis, `make bootstrap` for idempotent setup, `make check` for service-independent gates, and `make ci` for the full local CI set.
- Read the relevant architecture, security, operations and framework guidance only for the touched scope. `apps/web/AGENTS.md` adds frontend-specific rules; it does not replace this file.
- For an existing Jira work item, use the `work-item-delivery` skill. Jira owns scope and status; GitHub owns code, review and CI/CD evidence; repository docs own durable engineering contracts.
- Make one coherent change. During implementation run focused tests and checks; before PR run the relevant integration gates, inspect the complete diff, and use independent reviewers only when they add concrete assurance.
- Keep one writer per branch. Preserve unrelated work. Do not add a framework, abstraction, test skip or parallel check without a demonstrated need.

## Safety and release

- Every private API authenticates at the Worker and checks local authorization. Keep R2 private. Never log credentials, connection strings or household data.
- Migrations are explicit, ordered and immutable once applied. Never run them at startup, during builds or in requests; test schema changes against isolated PostgreSQL.
- Never write to providers, alter secrets, run production migrations, change privileges or deploy without explicit authorization for the target and operation. Green CI or an issue is not authorization.
- Production release requires an integrated main SHA with trusted CI and required `verify`, fresh eligibility, compatible schema and verified privileges. CD never applies migrations or promotes PR artifacts; serialization, freshness checks and published-revision smoke gates remain mandatory. Do not perform a blind rollback.

## Context and delegation

- Skills in `.agents/skills` are progressive, task-specific workflows; use them when their trigger matches rather than copying them into this file.
- Codex profiles in `.codex/agents` are instructed to review without edits; they inherit the parent session's permissions, so use a read-only sandbox for review where the client supports it. Delegate only independent investigation or review with a concrete benefit; the primary agent owns scope, edits, decisions and integration. Do not delegate sensitive provider operations or credentials.
- Git hooks and required CI checks enforce deterministic rules. Codex hooks are not a substitute; add one only for a distinct, low-cost need and after its trust and failure behavior are understood.
- Future domain patterns in Jira are proposals until their own issue is accepted. Do not treat planned aggregates, repositories, events or Unit of Work patterns as current requirements.
