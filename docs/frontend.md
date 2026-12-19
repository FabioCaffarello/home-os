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
- Give pages explicit loading, empty, denied and recoverable error states. Do not show provider or database errors directly. Every private page must obtain an active Clerk session and revalidate the active local account before loading provider profile data; the route owns redirect and denial outcomes, and a layout or Proxy check alone is insufficient.
- Keep profile identity attributes sourced from Clerk. Do not persist a second editable copy without a product requirement.
- Build mobile-first layouts that continue to work at desktop widths. Preserve semantic landmarks, keyboard operation, visible focus and meaningful accessible names.

## Module ownership and dependency direction

Keep the App Router as the composition root. Add feature modules only with real functionality; do not create empty feature scaffolding. A feature owns its product components, local hooks, contracts and presentation behavior. Routes import a feature only through an explicit public entry: `index.ts`/`index.tsx` for its client-safe surface and `server.ts`/`server.tsx` for a server-only presentation surface, which must import `server-only`. Keep these entries separate; do not build universal barrels that mix them. Authorized reads and provider orchestration remain in `src/server`. Features must not import route entry points or other features directly. When behavior has multiple legitimate consumers, move the shared capability to an appropriately owned shared module.

| Source                                        | May depend on                                                                                                     | Must not depend on                                                                                     |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| App Router routes and layouts                 | Same-route local composition, feature public entries, shared presentation, pure utilities, server composition     | Other route entry points, feature internals, core/kernel/database/storage or runtime adapters directly |
| `features/<name>`                             | Its own modules, shared UI/patterns/feedback, shared hooks/providers, pure utilities, explicit server composition | App Router routes, application-shell components, or another feature's internals                        |
| `components/ui`                               | UI primitives and pure utilities                                                                                  | Patterns/layout/feedback, features, routes, server modules                                             |
| `components/patterns`                         | UI primitives, patterns and pure utilities                                                                        | Routes, features, server modules                                                                       |
| `components/layout` and `components/feedback` | UI primitives, patterns, shared hooks/providers and pure utilities                                                | Routes, features, server modules                                                                       |
| Shared `hooks` and `providers`                | Other shared hooks/providers and pure utilities                                                                   | Routes, features, shared visual components, server modules                                             |
| `lib`                                         | Other pure utilities and browser-safe external packages                                                           | Routes, features, components, hooks/providers, server modules                                          |
| `server`                                      | Server composition, `@home-os/core`, and required runtime adapters through declared public exports                | Routes and shared presentation/client modules                                                          |

### Component placement and composition

Use the lowest layer that owns the behavior. These layers describe ownership; they do not require every element to become a React component.

| Owner                 | Put here                                                                                                        | Keep out                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `components/ui`       | Low-level, accessible controls and display primitives derived from shadcn/ui; shared variants and generic props | Product rules, feature copy, data fetching, route or shell decisions  |
| `components/patterns` | App-agnostic compositions of primitives that have real reuse or a stable, independently meaningful contract     | Feature-specific behavior, provider state, route composition          |
| `components/feedback` | Generic loading, empty, status, and recoverable-error presentation that can serve multiple owners               | Deciding whether a user is authorized or exposing raw provider errors |
| `components/layout`   | App-wide shell pieces genuinely shared across routes                                                            | A route-group-only shell or feature-specific controls                 |
| `features/<name>`     | Product behavior, feature-owned UI, contracts, and feature-local hooks behind a public entry                    | Cross-feature reuse, App Router ownership, generic shared primitives  |
| `app`                 | URL ownership and composition of a route or route-group shell                                                   | A component library or feature internals                              |

Keep a one-route composition beside its route or in that route's `layout.tsx`. Promote it only when another real consumer appears or it owns a stable cross-route responsibility. Similar styling alone is not a reason to share. Shared patterns can serve several features; a feature component stays with its product behavior even if it is visually reusable today. The App Router composes feature public entries and app-shell pieces; features do not import the app shell.

Current inventory and ownership:

| Existing code                                                                        | Current owner and placement                                                               | Follow-up                                                                                             |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `components/ui/button.tsx`                                                           | Shared shadcn-derived primitive; used by public and protected controls and Clerk sign-out | Keep as the canonical action control; navigation composes it with links only when button styling fits |
| `components/ui/card.tsx`                                                             | Shared shadcn-derived display primitive used by identity account presentation             | Add other primitives only for real consumers                                                          |
| `app/(public)/landing-sections.tsx`                                                  | Public-route composition; stays beside its only route consumer                            | Keep local while there is no second consumer                                                          |
| `features/identity/index.ts` and `features/identity/components/sign-out-control.tsx` | Client-safe identity behavior used by the auth sign-out route and protected shell         | Keep Clerk's sign-out ownership; expose only through the client-safe feature entry                    |
| `features/identity/server.ts` and `features/identity/components/account-card.tsx`    | Server-only identity presentation with a minimal display contract                         | Keep provider objects and acquisition out of the feature; expose only through the server entry        |
| `server/identity/protected-account.ts`                                               | Server-only session authorization reuse, Clerk profile acquisition, and minimal mapping   | Keep route redirects and presentation in the route/feature                                            |
| `app/(protected)/app/page.tsx`                                                       | Protected route outcome and composition                                                   | Keep provider acquisition and account mapping in server composition                                   |
| `app/(protected)/app/error.tsx`                                                      | Protected-route recovery UI                                                               | Keep route-local; retry action consumes the shared Button primitive                                   |
| `app/(auth)/layout.tsx` and `app/(protected)/app/layout.tsx`                         | Route-scoped Clerk providers and their route-group composition                            | Keep provider scope at these layouts; do not promote Clerk to the root layout                         |

This inventory records current placement and semantic ownership. Feature entries remain separate from shared UI and server data acquisition.

Treat shadcn/ui as locally owned source code, not as a runtime component package. `components.json` configures where the CLI places source; it is not an instruction to install a catalog. Review generated or updated code for current React/RSC behavior, semantics, accessibility, design tokens, and compatibility with the installed primitive base before adopting it. Use `components/ui/button.tsx` for actions, including controls wrapped by Clerk. When navigation needs button styling, compose `Button asChild` with `next/link` so the rendered control remains an anchor. Do not repeat button primitive classes at call sites. Semantic HTML such as headings, lists, sections, and landmarks remains direct markup.

### Hook, state, and provider ownership

Keep interaction state and handlers in the consuming component until more than one component in the same feature needs the same client behavior; then use a feature-local hook. Put a hook in shared `src/hooks` only when it is browser-safe, feature-agnostic, and has at least two real consumers with independent owners. Do not create empty hook directories or shared hooks that merely rename one call site. Client hooks are for presentation and interaction; they never authorize access or replace server-side reads and checks.

Keep feature state and hooks inside the feature. Use a provider only for shared live client state or a library context that multiple descendants require, and mount it at the narrowest route layout that contains those consumers. Add a root provider only when every route needs it and it preserves static rendering and route-specific security behavior. In particular, do not move Clerk's route-scoped provider to the root layout.

The browser dependency closure must not reach `server`, `@home-os/core`, `@home-os/kernel`, database/storage packages, authorization state, Node built-ins, or private environment variables. Keep the existing Worker/admin and workspace-export rules as additional boundaries. `pnpm architecture` is the executable contract; add both permitted and forbidden fixtures when changing it. The existing dependency-cruiser browser rule still covers the legacy `src/client` path and remains until equivalent coverage is demonstrated.

## Component, state and contract conventions

- Compose from `components/ui` primitives through app-neutral patterns or feedback into feature-owned UI or app-shell composition, then into `app` routes/layouts. Features and app-shell components are separate branches; the route is their composition root. Shared visual components do not own product rules.
- Prefer composition and small typed props. Use a client boundary only for browser APIs, interaction state, event handlers, lifecycle behavior or client-only integrations.
- Reuse the existing shared control when its semantics and API fit. Do not hand-style a second version of a shared button or wrap semantic markup in components without an ownership or reuse reason.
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
