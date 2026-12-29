---

name: product-discovery
description: Define or refine a Home OS product problem, capability slice or acceptance outcome. Use before proposing new product work or when the intended user outcome is unclear.
---

Read `docs/product.md`, the relevant domain and application contracts, and `docs/engineering-workflow.md`. For existing roadmap work, use the configured Atlassian MCP read-only unless the user explicitly authorizes a bounded write.

1. Separate observed implementation, evidence, inference, hypothesis and accepted decision.
2. Name the people, trigger, job and outcome. Do not begin with a feature list.
3. Check current capability and permission boundaries in server/application contracts. A role, UI state or Jira issue is not authorization.
4. Compare a small number of slices by value/frequency, urgency, dependencies, risk/complexity and confidence. Avoid false precision.
5. State exclusions, unresolved semantics, privacy implications and a way to validate with minimal data.
6. Reconcile related Jira work before proposing an issue. Do not duplicate or update status without authorization.

Stop before implementation when an unresolved product decision changes data visibility, financial meaning or consent. Output a concise recommendation, evidence, alternatives and decision gate. Do not claim user research that was not conducted.
