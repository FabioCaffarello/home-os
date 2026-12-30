.PHONY: format-check lint typecheck architecture test test-scope test-integration test-e2e build audit check-static check ci commitlint kernel-snapshot-verify
format-check: runtime-check ## Check formatting
	pnpm format:check
lint: runtime-check ## Run lint
	pnpm lint
typecheck: runtime-check ## Check TypeScript projects by runtime
	pnpm typecheck
architecture: runtime-check ## Check dependency boundaries
	pnpm architecture
test: runtime-check ## Run unit and architecture tests
	pnpm test
test-scope: runtime-check ## Run unit tests for a named scope
	@case "$(SCOPE)" in \
		kernel) pnpm exec vitest run packages/kernel/src packages/kernel/test ;; \
		core) pnpm exec vitest run packages/core/src packages/core/test ;; \
		identity) pnpm exec vitest run packages/core/src/identity/domain/application-user-id.spec.ts packages/core/test/identity.spec.ts packages/core/test/identity-repository-contract.spec.ts packages/persistence-postgres/test/application-user-mapper.spec.ts ;; \
		household) pnpm exec vitest run packages/core/test/household*.spec.ts packages/persistence-postgres/test/household packages/persistence-postgres/src/household packages/persistence-postgres/test/command-facts.spec.ts apps/web/src/server/household/presentation.test.ts ;; \
		admission) pnpm exec vitest run packages/core/test/household-admission-application.spec.ts packages/core/test/household-invitation.spec.ts packages/persistence-postgres/src/household/postgres-household-invitations.test.ts packages/persistence-postgres/test/command-facts.spec.ts ;; \
		agreements) pnpm exec vitest run packages/core/test/household-agreement.spec.ts packages/core/test/household-agreement-application.spec.ts packages/persistence-postgres/test/command-facts.spec.ts ;; \
		financial-management) pnpm exec vitest run packages/core/test/financial-management*.spec.ts packages/persistence-postgres/src/financial-management ;; \
		*) printf 'Set SCOPE to kernel, core, identity, household, admission, agreements, or financial-management.\n' >&2; exit 2 ;; \
	esac
test-integration: runtime-check ## Run isolated PostgreSQL integration tests against the dedicated local test database
	@HOME_OS_TEST_DATABASE_URL="$${HOME_OS_TEST_DATABASE_URL:-postgresql://home_os_local:home_os_local_only@127.0.0.1:55432/home_os_f0_test}" pnpm test:integration
test-e2e: runtime-check ## Run browser smoke tests
	pnpm test:e2e
build: runtime-check ## Build frontend and validate Worker bundle
	pnpm build
audit: runtime-check ## Check dependency vulnerabilities at high severity
	pnpm audit --audit-level high
check-static: runtime-check format-check lint typecheck architecture db-check test
check: check-static build ## Run service-independent quality gates
ci: check-static test-integration audit ## Run all CI gates (requires test PostgreSQL and Chromium)
	pnpm exec vitest run tests/next-server-actions.compiler.test.ts
	tooling/open-next-local.sh sh -ec 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY= CLERK_SECRET_KEY= pnpm build && HOME_OS_E2E_REUSE_BUILD=1 pnpm test:e2e'
commitlint: runtime-check ## Check a commit message supplied with MSG_FILE
	@test -n "$(MSG_FILE)" || { echo 'MSG_FILE is required' >&2; exit 1; }
	pnpm exec commitlint --edit "$(MSG_FILE)"
.PHONY: commitlint-range
commitlint-range: runtime-check ## Validate commits between BASE_SHA and HEAD_SHA
	@test -n "$$BASE_SHA" && test -n "$$HEAD_SHA" || { echo 'BASE_SHA and HEAD_SHA are required' >&2; exit 1; }
	pnpm exec commitlint --from "$$BASE_SHA" --to "$$HEAD_SHA" --verbose
kernel-snapshot-verify: runtime-check ## Verify the external inherited snapshot without changing it
	node tooling/kernel/verify-snapshot.mjs
