<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Home OS frontend contract

- Treat `src/app` as the route and layout composition root. Keep route handlers focused on HTTP and call server composition through `src/server`.
- Put product behavior, owned UI, contracts, and feature-local hooks in a real `src/features/<name>` module. Routes import features through public entries: `index.ts`/`index.tsx` for client-safe exports and `server.ts`/`server.tsx` for server-only presentation (which must import `server-only`). Keep the entries separate; keep authorized data acquisition in `src/server`. Features do not import routes, app-shell components, or other features. Do not add empty feature scaffolding.
- Place low-level shadcn-derived controls in `src/components/ui`, app-neutral reused compositions in `patterns`, generic reusable states in `feedback`, and truly cross-route shell pieces in `layout`. Keep one-route compositions in the route/layout and feature behavior in its feature; visual similarity alone does not justify extraction.
- Import low-level primitive libraries only inside `src/components/ui`; routes, features, patterns, feedback, and global components consume Home OS primitives. The architecture check enforces recognized primitive-package ownership.
- Keep hooks component-local first, feature-local when behavior is reused within a feature, and in `src/hooks` only for browser-safe behavior with multiple independent consumers. Mount providers at the narrowest route layout; client hooks and providers never authorize server data access.
- Prefer an existing shared primitive such as `Button` over hand-styled duplicates when its API and semantics fit. Keep links as links and actions as buttons; do not turn semantic markup into components without an ownership or reuse reason.
- Use Server Components by default. Add `"use client"` only for interaction or browser-only behavior, and keep the boundary narrow. Never pass secrets, domain aggregates, infrastructure objects, private metadata, or authorization state into client props.
- Every private server data access authenticates Clerk and checks the active local account at that entry point. Proxy and client state are navigation/UX aids, not authorization.
- Use Server Components and authorized server-only composition for reads; use Server Actions only as feature-owned mutation adapters over server composition. Keep native forms and serializable result state, and reauthenticate/re-authorize every private action at invocation.
- Read the relevant installed Next.js guide under `node_modules/next/dist/docs/` before changing framework conventions. Verify runtime-sensitive behavior in the local OpenNext Worker preview.
- When changing imports or module layout, update positive and negative fixtures in `tests/workspace-boundaries.test.js` or `tests/architecture.test.ts`; run `pnpm architecture`, then the applicable `make check` and browser/integration gates.
- Follow `docs/frontend.md`, `docs/security.md`, and `docs/engineering-workflow.md`; Jira owns scope/status and the configured Atlassian MCP is the Jira interface.
- For user-critical public, auth, and protected flows, extend the existing Playwright suites with role/name, direct-navigation, refresh, responsive, keyboard-focus, and failure-state assertions. Use `@axe-core/playwright` on interactive experiences we own; automated scans are a partial signal and do not establish WCAG conformance. Keep exclusions narrowly scoped to provider-owned UI and document them in `docs/frontend.md`.
- Run `pnpm architecture` after changing imports or module layout, then the applicable `make check`, `make test-e2e`, and local Worker/approved Clerk gates. Never describe a skipped provider-dependent test as passing; keep provider credentials out of source and reports.
- Keep Jira as the scope/status source and GitHub as the review/CI source. Update the active work item at material start, blockers, and delivery with concise sanitized evidence; do not mark it complete before review and integration.
