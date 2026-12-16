.PHONY: format-check lint typecheck architecture test test-integration test-e2e build audit check ci commitlint kernel-snapshot-verify
format-check: ## Check formatting
	pnpm format:check
lint: ## Run lint
	pnpm lint
typecheck: ## Check TypeScript including isolated kernel
	pnpm typecheck
architecture: ## Check dependency boundaries
	pnpm architecture
test: ## Run unit and Worker runtime tests
	pnpm test
test-integration: ## Run isolated PostgreSQL integration tests against the dedicated local test database
	@HOME_OS_TEST_DATABASE_URL="$${HOME_OS_TEST_DATABASE_URL:-postgresql://home_os_local:home_os_local_only@127.0.0.1:55432/home_os_f0_test}" pnpm test:integration
test-e2e: ## Run browser smoke tests
	pnpm test:e2e
build: ## Build frontend and validate Worker bundle
	pnpm build
audit: ## Check dependency vulnerabilities at high severity
	pnpm audit --audit-level high
check: format-check lint typecheck architecture db-check test build ## Run service-independent quality gates
ci: check test-integration test-e2e audit ## Run all CI gates (requires test PostgreSQL and Chromium)
commitlint: ## Check a commit message supplied with MSG_FILE
	@test -n "$(MSG_FILE)" || { echo 'MSG_FILE is required' >&2; exit 1; }
	pnpm exec commitlint --edit "$(MSG_FILE)"
.PHONY: commitlint-range
commitlint-range: ## Validate commits between BASE_SHA and HEAD_SHA
	@test -n "$$BASE_SHA" && test -n "$$HEAD_SHA" || { echo 'BASE_SHA and HEAD_SHA are required' >&2; exit 1; }
	pnpm exec commitlint --from "$$BASE_SHA" --to "$$HEAD_SHA" --verbose
kernel-snapshot-verify: ## Verify the external inherited snapshot without changing it
	node tooling/kernel/verify-snapshot.mjs
