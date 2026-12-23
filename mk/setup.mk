.PHONY: runtime-check bootstrap install hooks db-up db-down
runtime-check: ## Validate the project Node and pnpm versions
	@. tooling/node/require-project-node.sh
bootstrap: runtime-check ## Install locked dependencies and enable project hooks
	@$(MAKE) --no-print-directory install hooks
install: runtime-check ## Install locked dependencies
	pnpm install --frozen-lockfile
hooks: runtime-check ## Install project Git hooks
	pnpm exec husky
db-up: ## Start local PostgreSQL 18 and ensure the isolated integration-test database exists
	docker compose -p home-os-pg18 up -d --wait
	@docker compose -p home-os-pg18 exec -T postgres psql -U home_os_local -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='home_os_f0_test'" | grep -q '^1$$' || docker compose -p home-os-pg18 exec -T postgres createdb -U home_os_local home_os_f0_test
db-down: ## Stop the local PostgreSQL service without removing data
	docker compose -p home-os-pg18 stop
.PHONY: doctor gh-inspect cloudflare-inspect cloudflare-infra-verify
doctor: runtime-check ## Inspect local prerequisites without changing them
	@printf 'Node.js %s; pnpm %s: OK\n' "$$(node --version)" "$$(pnpm --version)"
	@if [ -d node_modules ]; then echo 'Dependencies: installed'; else echo 'Dependencies: missing (run make bootstrap)' >&2; exit 1; fi
	@if ! command -v docker >/dev/null 2>&1; then echo 'Docker: unavailable (database-backed workflows need Docker)'; \
	elif ! docker compose version >/dev/null 2>&1; then echo 'Docker Compose: unavailable (database-backed workflows need Docker)' >&2; \
	elif ! docker compose -p home-os-pg18 ps --status running -q postgres 2>/dev/null | grep -q .; then echo 'Local PostgreSQL: stopped (run make db-up for database-backed workflows)'; \
	elif ! docker compose -p home-os-pg18 exec -T postgres psql -U home_os_local -d home_os_local -Atc "SHOW server_version_num" 2>/dev/null | awk '{ if ($$1 >= 180000 && $$1 < 190000) ok=1 } END { exit !ok }'; then echo 'Local PostgreSQL: unavailable or not PostgreSQL 18' >&2; exit 1; \
	else echo 'Local PostgreSQL 18: OK'; fi
gh-inspect: runtime-check ## Inspect GitHub authentication and current repository
	./tooling/gh/inspect.sh
cloudflare-inspect: runtime-check ## Inspect local Cloudflare tooling
	./tooling/cloudflare/inspect.sh
cloudflare-infra-verify: runtime-check ## Verify Hyperdrive, private R2 and Worker URL configuration (read-only)
	node tooling/cloudflare/verify-infrastructure.mjs
.PHONY: cloudflare-verify gh-env-plan gh-env-status gh-env-sync deploy-preflight worker-build worker-deploy deploy-smoke
cloudflare-verify: runtime-check ## Verify production Cloudflare account token and Worker (read-only)
	node tooling/cloudflare/verify.mjs
gh-env-plan: runtime-check ## Show allowed GitHub environment configuration without values
	node tooling/gh/sync.mjs plan FabioCaffarello/home-os production
gh-env-status: runtime-check ## Inspect configured GitHub environment names (read-only)
	node tooling/gh/sync.mjs status FabioCaffarello/home-os production
gh-env-sync: runtime-check ## Update allowlisted GitHub environment values; requires explicit APPLY=yes
	@test "$(APPLY)" = yes || { echo 'Explicit APPLY=yes is required' >&2; exit 1; }
	node tooling/gh/sync.mjs sync FabioCaffarello/home-os production --apply $(if $(ONLY),--only "$(ONLY)") $(if $(REPLACE_SECRETS),--replace-secrets)
worker-build: runtime-check ## Build assets and validate Worker bundle without deploying
	pnpm build
deploy-preflight: runtime-check ## Verify whether production deployment configuration is complete
	node tooling/cloudflare/preflight.mjs
worker-deploy: runtime-check ## Deploy only from a verified main CI revision through the protected GitHub environment
	node tooling/cloudflare/deploy.mjs
deploy-smoke: runtime-check ## Run public landing and anonymous private-session smoke checks
	node tooling/cloudflare/smoke.mjs postdeploy
.PHONY: bootstrap-preflight build-preflight
bootstrap-preflight: runtime-check ## Check bootstrap configuration without remote mutations
	node tooling/cloudflare/preflight.mjs bootstrap
build-preflight: runtime-check ## Check local build artifacts without credentials
	node tooling/cloudflare/preflight.mjs build
.PHONY: neon-version neon-login neon-roles-plan neon-roles-provision
neon-version: runtime-check ## Show the pinned Neon CLI version
	pnpm exec neon --version
neon-login: runtime-check ## Authenticate to Neon via browser (modifies local credentials)
	pnpm exec neon login
neon-roles-plan: runtime-check ## Show the reviewed Neon role and grant plan without connecting or mutating
	node tooling/neon/roles.mjs plan
neon-roles-provision: runtime-check ## Provision authorized production Neon roles (requires TARGET=production APPLY=yes)
	@test "$(TARGET)" = production || { echo 'Explicit TARGET=production is required' >&2; exit 2; }
	@test "$(APPLY)" = yes || { echo 'Explicit APPLY=yes is required' >&2; exit 2; }
	TARGET="$(TARGET)" APPLY="$(APPLY)" node tooling/neon/provision-remote.mjs
.PHONY: neon-inspect
neon-inspect: runtime-check ## Inspect the specified Neon project and branch (read-only)
	node tooling/neon/inspect.mjs
.PHONY: neon-verify
neon-verify: runtime-check ## Verify Neon target and owner connectivity read-only
	node tooling/neon/verify.mjs
.PHONY: neon-verify-app-roles neon-release-eligibility
neon-verify-app-roles: runtime-check ## Verify Home OS migrator and runtime roles read-only
	node tooling/neon/verify-application-roles.mjs
neon-release-eligibility: runtime-check ## Require a compatible production schema and runtime privileges for release
	pnpm exec tsx tooling/neon/release-eligibility.ts
