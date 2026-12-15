.PHONY: install hooks db-up db-down
install: ## Install locked dependencies
	pnpm install --frozen-lockfile
hooks: ## Install project Git hooks
	pnpm exec husky
db-up: ## Start local PostgreSQL 18 and ensure the isolated integration-test database exists
	docker compose -p home-os-pg18 up -d --wait
	@docker compose -p home-os-pg18 exec -T postgres psql -U home_os_local -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='home_os_f0_test'" | grep -q '^1$$' || docker compose -p home-os-pg18 exec -T postgres createdb -U home_os_local home_os_f0_test
db-down: ## Stop the local PostgreSQL service without removing data
	docker compose -p home-os-pg18 stop
.PHONY: doctor gh-inspect cloudflare-inspect cloudflare-infra-verify
doctor: ## Inspect local prerequisites without changing them
	@node --version
	@pnpm --version
	@docker compose version
	@docker compose -p home-os-pg18 ps
	@docker compose -p home-os-pg18 exec -T postgres psql -U home_os_local -d home_os_local -Atc "SHOW server_version_num" | awk '{ if ($$1 < 180000 || $$1 >= 190000) { print "PostgreSQL 18 required" > "/dev/stderr"; exit 1 } print "PostgreSQL 18: OK" }'
gh-inspect: ## Inspect GitHub authentication and current repository
	./tooling/gh/inspect.sh
cloudflare-inspect: ## Inspect local Cloudflare tooling
	./tooling/cloudflare/inspect.sh
cloudflare-infra-verify: ## Verify Hyperdrive, private R2 and Worker URL configuration (read-only)
	node tooling/cloudflare/verify-infrastructure.mjs
.PHONY: cloudflare-verify gh-env-plan gh-env-status gh-env-sync deploy-preflight worker-build worker-deploy deploy-smoke
cloudflare-verify: ## Verify production Cloudflare account token and Worker (read-only)
	node tooling/cloudflare/verify.mjs
gh-env-plan: ## Show allowed GitHub environment configuration without values
	node tooling/gh/sync.mjs plan FabioCaffarello/home-os production
gh-env-status: ## Inspect configured GitHub environment names (read-only)
	node tooling/gh/sync.mjs status FabioCaffarello/home-os production
gh-env-sync: ## Update allowlisted GitHub environment values; requires explicit APPLY=yes
	@test "$(APPLY)" = yes || { echo 'Explicit APPLY=yes is required' >&2; exit 1; }
	node tooling/gh/sync.mjs sync FabioCaffarello/home-os production --apply $(if $(ONLY),--only "$(ONLY)") $(if $(REPLACE_SECRETS),--replace-secrets)
worker-build: ## Build assets and validate Worker bundle without deploying
	pnpm build
deploy-preflight: ## Verify whether production deployment configuration is complete
	node tooling/cloudflare/preflight.mjs
worker-deploy: ## Deploy only from a verified main CI revision through the protected GitHub environment
	node tooling/cloudflare/deploy.mjs
deploy-smoke: ## Run authenticated production smoke checks (requires Access service token)
	node tooling/cloudflare/smoke.mjs postdeploy
.PHONY: bootstrap-preflight build-preflight
bootstrap-preflight: ## Check bootstrap configuration without remote mutations
	node tooling/cloudflare/preflight.mjs bootstrap
build-preflight: ## Check local build artifacts without credentials
	node tooling/cloudflare/preflight.mjs build
.PHONY: neon-version neon-login neon-roles-plan neon-roles-provision
neon-version: ## Show the pinned Neon CLI version
	pnpm exec neon --version
neon-login: ## Authenticate to Neon via browser (modifies local credentials)
	pnpm exec neon login
neon-roles-plan: ## Show the reviewed Neon role and grant plan without connecting or mutating
	node tooling/neon/roles.mjs plan
neon-roles-provision: ## Provision authorized production Neon roles (requires TARGET=production APPLY=yes)
	@test "$(TARGET)" = production || { echo 'Explicit TARGET=production is required' >&2; exit 2; }
	@test "$(APPLY)" = yes || { echo 'Explicit APPLY=yes is required' >&2; exit 2; }
	TARGET="$(TARGET)" APPLY="$(APPLY)" node tooling/neon/provision-remote.mjs
.PHONY: neon-inspect
neon-inspect: ## Inspect the specified Neon project and branch (read-only)
	node tooling/neon/inspect.mjs
.PHONY: neon-verify
neon-verify: ## Verify Neon target and owner connectivity read-only
	node tooling/neon/verify.mjs
.PHONY: neon-verify-app-roles
neon-verify-app-roles: ## Verify Home OS migrator and runtime roles read-only
	node tooling/neon/verify-application-roles.mjs
