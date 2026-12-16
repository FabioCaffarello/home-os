# Home OS

Home OS is a private household application. This repository is public; application access is controlled separately. The current product shell provides operator-provisioned Clerk sign-in, local account authorization, a profile and an empty home screen. Household business domains are not implemented.

The application is a React/Vite single page app served by a Hono Worker. Cloudflare Access protects the origin; Clerk verifies application sessions; PostgreSQL stores the local account allowlist and roles. The Worker is the only application boundary for private APIs. Browser route guards are user experience, never authorization.

Requirements: Node 24, pnpm 10 and Docker Compose.

```sh
make install
make hooks
make db-up
make check
make dev
```

See [development](docs/development.md), [architecture](docs/architecture.md), [frontend](docs/frontend.md), [security](docs/security.md), [operations](docs/operations.md) and [engineering workflow](docs/engineering-workflow.md). Jira is the work and acceptance source of truth; GitHub is the source for code and delivery evidence.
