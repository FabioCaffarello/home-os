# Home OS

A private household application in its engineering foundation phase. No household business features are implemented. The GitHub repository is public; application access is protected separately by Cloudflare Access.

The foundation remains **incomplete**. As of 2026-12-15, the Hono Worker is published behind Cloudflare Access, the latest recorded deployment and post-deployment health checks succeeded, and PostgreSQL/Drizzle has an operational baseline. R2 write lifecycle, a second human identity, and several architecture and operations acceptance items remain unverified. No household business features are implemented.

Requirements: Node 24.24.0, pnpm 10.33.2 and Docker Compose. From the repository root:

```sh
make install
make hooks
make db-up
make check
make dev
```

`make dev` starts the integrated local Worker, PostgreSQL and R2 emulation; use `make dev-ui` for the frontend-only Vite server. Future production deployments use the manual CD workflow and exact-main-SHA checks. See [development](docs/development.md), [architecture](docs/architecture.md), [operations](docs/operations.md), and the [engineering workflow](docs/engineering-workflow.md) for configuration, delivery and remaining work.
