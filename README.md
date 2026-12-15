# Home OS

A private household application in its engineering foundation phase. No household business features are implemented.

The current repository is a **partial foundation**, not production-ready. React/Vite serves the initial page, a Hono Worker exposes basic health probes, and PostgreSQL/Drizzle provides an operational schema baseline.

Requirements: Node 24.24.0, pnpm 10.33.2 and Docker Compose. From the repository root:

```sh
make install
make hooks
make db-up
make check
make dev
```

`make dev` starts the integrated local Worker, PostgreSQL and R2 emulation; use `make dev-ui` for the frontend-only Vite server. Production publication remains gated by the manual CD workflow and verified infrastructure. See [development](docs/development.md), [architecture](docs/architecture.md), and [operations](docs/operations.md) for configuration, testing and remaining setup.
