.PHONY: dev dev-ui dev-worker dev-stop dev-stop-ui dev-stop-worker format db-generate db-migrate db-migrate-plan db-status db-check db-roles-apply db-roles-verify db-runtime-grants household-provision-local zip-export
LOCAL_DATABASE_URL ?= postgresql://home_os_local:home_os_local_only@127.0.0.1:55432/home_os_local
HOUSEHOLD_PROVISION_DATABASE_URL ?= postgresql://home_os_local:home_os_local_only@127.0.0.1:55432/home_os_f0_test
dev: runtime-check db-up db-migrate ## Start integrated local PostgreSQL, Worker and R2 development
	pnpm dev:worker
dev-ui: runtime-check ## Start the Next.js development server without the local Worker
	pnpm dev
dev-worker: runtime-check db-up db-migrate ## Start the integrated local Worker and R2 emulator
	pnpm dev:worker
dev-stop: dev-stop-ui dev-stop-worker ## Stop Home OS development servers on ports 3000 and 8787
dev-stop-ui: runtime-check ## Stop this repository's Next.js development server on port 3000
	node tooling/dev/stop.mjs ui
dev-stop-worker: runtime-check ## Stop this repository's local Worker on port 8787
	node tooling/dev/stop.mjs worker
format: runtime-check ## Format repository files (modifies files)
	pnpm format
db-generate: runtime-check ## Generate a migration (modifies files)
	pnpm db:generate
db-migrate: runtime-check ## Apply pending versioned migrations locally; production additionally requires TARGET=production APPLY=yes
	@HOME_OS_ADMIN_DATABASE_URL="$(LOCAL_DATABASE_URL)" TARGET="$(if $(TARGET),$(TARGET),local)" APPLY="$(APPLY)" OPERATION=migrate pnpm db:migrate
db-migrate-plan: runtime-check ## Read-only migration state and baseline identity for an explicit target
	@HOME_OS_ADMIN_DATABASE_URL="$(LOCAL_DATABASE_URL)" TARGET="$(if $(TARGET),$(TARGET),local)" OPERATION=status pnpm db:migrate
db-status: runtime-check ## Read-only migration state for an explicit target (local by default)
	@HOME_OS_ADMIN_DATABASE_URL="$(LOCAL_DATABASE_URL)" TARGET="$(if $(TARGET),$(TARGET),local)" OPERATION=status pnpm db:migrate
household-provision-local: runtime-check ## Attach a synthetic account in the isolated local test database
	@HOME_OS_ADMIN_DATABASE_URL="$(HOUSEHOLD_PROVISION_DATABASE_URL)" pnpm household:provision-local
db-runtime-grants: runtime-check ## Apply reviewed runtime SELECT grants after TARGET=production migrations (requires APPLY=yes)
	@test "$(TARGET)" = production || { echo 'Explicit TARGET=production is required' >&2; exit 2; }
	@test "$(APPLY)" = yes || { echo 'Explicit APPLY=yes is required' >&2; exit 2; }
	TARGET="$(TARGET)" APPLY="$(APPLY)" node tooling/neon/grant-runtime-metadata.mjs
db-check: runtime-check ## Validate migration snapshots
	pnpm db:check
db-roles-apply: runtime-check ## Provision roles only on the dedicated local home_os_f0_roles_test database (requires APPLY=yes)
	@test "$(APPLY)" = yes || { echo 'Explicit APPLY=yes is required' >&2; exit 1; }
	node tooling/neon/roles.mjs apply-local
db-roles-verify: runtime-check ## Verify local role attributes and effective privileges (read-only)
	node tooling/neon/roles.mjs verify-local
zip-export: ## Create a validated, secret-scanned ZIP of the committed HEAD snapshot
	sh tooling/zip/export.sh
