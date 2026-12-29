# Home OS

Home OS is a private household application for collaborative household coordination. The current product shell provides operator-provisioned Clerk identity, local account authorization and profile, alongside Household and Agreements capabilities. Financial management, collaborative shopping, routine and calendar capabilities remain future product work.

The application is built with Next.js App Router and React, deployed to Cloudflare Workers through OpenNext. Clerk verifies application sessions and PostgreSQL stores local identity, Household and Agreements state. Private data is authorized at server entry points. Browser state and route guards improve navigation but never authorize data access.

Requirements: Node 24, pnpm 10 and Docker Compose.

```sh
make install
make hooks
make db-up
make check
make dev
```

See [product direction](docs/product.md), [design language](docs/design-system.md), [development](docs/development.md), [architecture](docs/architecture.md), [frontend](docs/frontend.md), [security](docs/security.md), [operations](docs/operations.md) and [engineering workflow](docs/engineering-workflow.md). Jira is the work and acceptance source of truth; GitHub is the source for code and delivery evidence.
