.PHONY: secret-scan

secret-scan: runtime-check ## Scan local Git changes for secrets with redacted output
	node tooling/security/gitleaks.mjs
