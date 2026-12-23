.PHONY: secret-scan neon-reconcile-production-roles

secret-scan: runtime-check ## Scan local Git changes for secrets with redacted output
	node tooling/security/gitleaks.mjs

neon-reconcile-production-roles: runtime-check ## Reconcile canonical PostgreSQL grants after migrations; requires TARGET=production APPLY=yes
	@test "$(TARGET)" = production -a "$(APPLY)" = yes || { echo "Set TARGET=production APPLY=yes explicitly" >&2; exit 2; }
	TARGET=production APPLY=yes pnpm exec tsx tooling/neon/reconcile-remote-roles.ts
