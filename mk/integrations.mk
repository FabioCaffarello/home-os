.PHONY: jira-inspect jira-model jira-list jira-item secret-scan

JIRA_JSON_ARG = $(if $(filter yes,$(JSON)),--json)
export KEY

jira-inspect: ## Inspect Jira identity and the allowlisted KAN project (read-only)
	node tooling/jira/cli.mjs inspect $(JIRA_JSON_ARG)

jira-model: ## Inspect KAN work types, statuses, and project-scoped workflow (read-only)
	node tooling/jira/cli.mjs model $(JIRA_JSON_ARG)

jira-list: ## List a bounded projection of KAN issues (read-only)
	node tooling/jira/cli.mjs list $(JIRA_JSON_ARG)

jira-item: ## Inspect one KAN issue key (read-only; requires KEY=KAN-123)
	@test -n "$$KEY" || { echo 'KEY=KAN-123 is required' >&2; exit 2; }
	node tooling/jira/cli.mjs item "$$KEY" $(JIRA_JSON_ARG)

secret-scan: ## Scan local Git changes for secrets with redacted output
	node tooling/security/gitleaks.mjs
