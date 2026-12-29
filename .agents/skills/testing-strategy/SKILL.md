---

name: testing-strategy
description: Choose proportionate Home OS tests and validation commands for a code change. Use when planning validation or when test scope is unclear.
---

Choose the narrowest test that exercises the changed behavior and its failure path. Prefer unit tests for pure decisions, isolated PostgreSQL 18 integration tests for database contracts, and Playwright/Worker tests for user-visible runtime behavior. Never use production or valuable persistent local data as a test target. Reuse existing fixtures, commands and artifacts; do not add a test runner, skip required checks or repeat the full suite after every small edit.

Use Make as the supported interface: `make test-scope SCOPE=kernel|core|identity|household|admission|agreements` for focused domain/application suites, `make check` for service-independent gates, and `make ci` when integration, browser and audit gates are required. Before PR, map acceptance criteria to test evidence, note pre-existing skips separately, and report what each command does not prove. Do not treat mocks as remote provider evidence.

For a visual or interaction change, reuse the existing Playwright and axe harness before proposing another lab. Record the route, state, viewport, locale/timezone assumptions, browser/runtime and whether data is synthetic. Inspect the rendered page and interact with the actual primary and recovery actions. Cover keyboard focus, labels, narrow and wide layouts, long content, pending/disabled/error states and browser console failures as applicable. Axe is a partial signal, not proof of WCAG conformance. A browser screenshot from a local prototype does not prove Next.js or OpenNext Worker behavior. Authenticated Worker evidence uses only the repository's isolated approved development fixture process and must be reported separately.

Visual regression captures require deterministic synthetic fixtures, stable viewport and font loading, an explicit change reason, and human review of each diff. Do not bulk-update snapshots or capture household data. Add a visual baseline only for a repeated, high-value consumer where existing role/state assertions do not adequately protect the contract. Do not introduce Storybook or a hook solely to duplicate Playwright, CI, Git or browser checks.
