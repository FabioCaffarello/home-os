# Frontend

Use Next.js App Router with React 19 and OpenNext on Cloudflare Workers. The landing page is public. Clerk sign-in and sign-out routes are part of the same app; private API authorization stays on the server.

## Structure and routing

- Keep URL-owning pages and layouts under `apps/web/src/app`; use Route Groups such as `(public)` and `(auth)` only when they clarify ownership or provide a shared layout without adding a URL segment. Keep one root layout and place `/` inside a group. Do not create an empty `(protected)` group; add it with the first real protected page and shell.
- Use Server Components for pages and layouts by default. Add Client Components only for browser APIs, event handlers, interactive state, lifecycle behavior, providers or client integrations, and keep each boundary close to its consumer.
- Keep `page.tsx` focused on route-level composition and `layout.tsx` on stable shared structure. Keep Route Handlers focused on HTTP semantics and delegate authorization/application composition to explicit server modules. Avoid server-side HTTP calls to the app's own Route Handlers when server composition can invoke the authorized service directly.
- Use static `metadata` for route metadata that does not depend on request data; use `generateMetadata` only when metadata depends on runtime inputs. Add `loading.tsx`, Suspense boundaries, `error.tsx`, or `not-found.tsx` when a route has real asynchronous work or a meaningful recovery state; do not add generic boundary files as boilerplate. Error boundaries are Client Components and must not expose provider or database errors.
- Use `redirect()` in server rendering for a deliberate navigation outcome and `NextResponse.redirect()` in Proxy only for fast request-level decisions. Validate any return path and prevent open redirects. Proxy may optimize navigation but cannot authorize private data; each private handler or data-access entry must authenticate and check the local active account.
- Rendering and caching remain conservative: do not opt into Next.js Cache Components, shared caching, `use cache`, ISR or route revalidation without a concrete public-data consumer and a reviewed cache policy. Request-specific authentication and private data stay uncached. Keep `Cache-Control: no-store` on private and operational responses; a Client Component must never receive private RSC props that could be reused across users. Preserve explicit dynamic route settings where runtime bindings or identity integrations require them.
- Clerk sign-in/out and the protected `/app` route use Clerk's strict, per-request nonce CSP and a dynamic `ClerkProvider`; keep the static compatibility CSP on other routes so the public landing remains statically rendered and cached. Scope strict CSP by exact route boundaries, and keep the `img-src data:` allowance limited to authentication pages. Keep the remaining `script-src 'unsafe-inline'` risk visible on routes that retain the compatibility policy.
- Keep database access, Clerk secrets and authorization in server-only modules invoked by route handlers or server components. A client-side route guard improves navigation only; every private API must independently authenticate the Clerk session and authorize its subject against the local account record.
- Keep route entry points focused on HTTP and page composition. Route Handlers call explicit server composition modules; they do not import `@home-os/core`, `@home-os/kernel`, `@home-os/database`, or `@home-os/object-storage` directly.
- Keep the root landing page public and independent of private account state.
- Give pages explicit loading, empty, denied and recoverable error states. Do not show provider or database errors directly. Every private page must call Clerk `auth().protect()` and revalidate the active local account before loading provider profile data; a layout or Proxy check alone is insufficient.
- Keep profile identity attributes sourced from Clerk. Do not persist a second editable copy without a product requirement.
- Build mobile-first layouts that continue to work at desktop widths. Preserve semantic landmarks, keyboard operation, visible focus and meaningful accessible names.

## Module ownership and dependency direction

Keep the App Router as the composition root. Add feature modules only with real functionality; do not create empty feature scaffolding. A feature owns its product components, local hooks, contracts and server-facing behavior. Routes import a feature only through its explicit `index.ts` or `index.tsx` public entry. Keep client-safe and server-only exports separate; do not build universal barrels that mix them. Features must not import route entry points or other features directly. When behavior has multiple legitimate consumers, move the shared capability to an appropriately owned shared module.

| Source                                        | May depend on                                                                                                 | Must not depend on                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| App Router routes and layouts                 | Same-route local composition, feature public entries, shared presentation, pure utilities, server composition | Other route entry points, feature internals, core/kernel/database/storage or runtime adapters directly |
| `features/<name>`                             | Its own modules, shared UI/patterns, shared hooks/providers, pure utilities, explicit server composition      | App Router routes or another feature's internals                                                       |
| `components/ui`                               | UI primitives and pure utilities                                                                              | Patterns/layout/feedback, features, routes, server modules                                             |
| `components/patterns`                         | UI primitives, patterns and pure utilities                                                                    | Routes, features, server modules                                                                       |
| `components/layout` and `components/feedback` | UI primitives, patterns, shared hooks/providers and pure utilities                                            | Routes, features, server modules                                                                       |
| Shared `hooks` and `providers`                | Other shared hooks/providers and pure utilities                                                               | Routes, features, shared visual components, server modules                                             |
| `lib`                                         | Other pure utilities and browser-safe external packages                                                       | Routes, features, components, hooks/providers, server modules                                          |
| `server`                                      | Server composition, `@home-os/core`, and required runtime adapters through declared public exports            | Routes and shared presentation/client modules                                                          |

The browser dependency closure must not reach `server`, `@home-os/core`, `@home-os/kernel`, database/storage packages, authorization state, Node built-ins, or private environment variables. Keep the existing Worker/admin and workspace-export rules as additional boundaries. `pnpm architecture` is the executable contract; add both permitted and forbidden fixtures when changing it. The existing dependency-cruiser browser rule still covers the legacy `src/client` path and remains until equivalent coverage is demonstrated.

## Component, state and contract conventions

- Use the hierarchy UI primitives → shared patterns → feature components → route/layout composition. Shared visual components do not own product rules.
- Prefer composition and small typed props. Use a client boundary only for browser APIs, interaction state, event handlers, lifecycle behavior or client-only integrations.
- Keep state with its authority: server data on the server, navigable state in the URL, interaction state in local components, and shared context close to its consumers. Add a client-state library only for a concrete use case.
- Pass minimal serializable presentation data to Client Components. Do not pass domain aggregates, provider responses, infrastructure objects, private metadata or authorization state.
- Validate untrusted inputs at the server boundary and normalize transport errors without exposing provider/database details. Keep domain invariants in the existing core/kernel packages.
- Colocate tests with behavior when useful; prefer behavioral assertions over snapshots or implementation-detail coupling.

## Visual system

Tailwind CSS 4 and shadcn/ui are the selected UI foundation for KAN-26. The Next.js app uses its Turbopack CSS loader, imports Tailwind from the root stylesheet and defines a small set of semantic CSS-variable tokens for shadcn components. Add shadcn components when a real interaction needs them; do not generate a component catalog in advance. Keep dependencies for iconography and animation out until needed.

Use semantic tokens for color, typography, borders, focus and interaction states. Maintain the current light visual identity; a dark theme is not required until a real product need justifies its token and interaction cost. Respect reduced-motion preferences. Keep `components.json` aligned with `src/components/ui`, `src/lib`, `src/hooks`, and the current Tailwind 4 CSS entry.

Shared layouts own the common page structure. Feature pages should compose these primitives rather than create parallel layouts. Keep provider branding and credentials out of source; the Clerk publishable key is public configuration, while its secret is server-only.

## Acceptance

For each frontend increment, verify direct navigation and refresh on nested routes, signed-out redirect, loading and empty states, small and wide viewports, keyboard focus, accessible names and browser console errors. Add Playwright coverage for user-critical flows and axe checks for new interactive pages owned by Home OS. Keep scans scoped away from provider-owned UI where Home OS cannot fix findings; Clerk-backed route scans exclude only its development-mode notice (`data-clerk-dev-mode-notice`), whose styling is provider-controlled. Automated scans catch only a subset of accessibility barriers and do not establish WCAG conformance. Component tests should be introduced when repeated UI behavior justifies them.

Validate Next.js behavior against the installed `apps/web/node_modules/next/dist/docs/` before changing framework conventions. A Next.js build or development server does not establish Cloudflare Worker behavior; run the local OpenNext/Wrangler preview for runtime-sensitive routes, cache policy, proxy behavior and CSP. Record provider-dependent results separately from local mocks.
