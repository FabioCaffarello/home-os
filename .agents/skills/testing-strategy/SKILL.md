---

name: testing-strategy
description: Choose proportionate Home OS tests and validation commands for a code change. Use when planning validation or when test scope is unclear.
---

Choose the narrowest test that exercises the changed behavior and its failure path. Prefer unit tests for pure decisions, isolated PostgreSQL 18 integration tests for database contracts, and Playwright/Worker tests for user-visible runtime behavior. Never use production or valuable persistent local data as a test target. Reuse existing fixtures, commands and artifacts; do not add a test runner, skip required checks or repeat the full suite after every small edit.

Use Make as the supported interface: `make test-scope SCOPE=kernel|core|identity|household|admission|agreements` for focused domain/application suites, `make check` for service-independent gates, and `make ci` when integration, browser and audit gates are required. Before PR, map acceptance criteria to test evidence, note pre-existing skips separately, and report what each command does not prove. Do not treat mocks as remote provider evidence.
