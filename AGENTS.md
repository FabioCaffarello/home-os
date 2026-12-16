# Home OS

Home OS is a private household application. The product shell includes operator-provisioned Clerk identity, local account authorization and profile. Household business domains remain out of scope until planned in Jira.

- Follow `docs/architecture.md` and `docs/operations.md`; source and executable configuration define actual behavior.
- For Jira work-item delivery, follow `docs/engineering-workflow.md` and use the `work-item-delivery` skill when its trigger matches.
- Do not recreate a shared domain kernel without real consumers. Browser code must not access databases, secrets or authorization state. Every private API authenticates at the Worker and checks local authorization. Applications must not depend on each other.
- Inspect Git state before changes; preserve user work. Never push, deploy, change remote infrastructure, or run remote migrations without explicit authorization.
- Keep database migrations explicit and versioned. Never run them from startup, builds, or requests; never rewrite applied migrations. Test against an isolated PostgreSQL database.
- Do not log secrets or connection strings. Keep R2 private. Do not rely on robots directives as access control.
- Implement the smallest coherent change, test behavior including failure paths, run `make check` and relevant integration tests, review the diff, and update documentation when behavior changes.
- Do not add speculative domain models, frameworks or dependencies. Record meaningful architecture decisions, not session narratives.
