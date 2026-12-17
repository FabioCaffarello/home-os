# Frontend

Use Next.js App Router with React 19 and OpenNext on Cloudflare Workers. The landing page is public. Clerk sign-in and sign-out routes are part of the same app; private API authorization stays on the server.

## Structure and routing

- Put routes and layouts under `apps/web/src/app`. Server Components are the default; add Client Components only for browser interactions that require them.
- Keep database access, Clerk secrets and authorization in server-only route handlers/adapters. A client-side route guard improves navigation only; every private API must independently authenticate the Clerk session and authorize its subject against the local account record.
- Keep the root landing page public and independent of private account state.
- Give pages explicit loading, empty, denied and recoverable error states. Do not show provider or database errors directly.
- Keep profile identity attributes sourced from Clerk. Do not persist a second editable copy without a product requirement.
- Build mobile-first layouts that continue to work at desktop widths. Preserve semantic landmarks, keyboard operation, visible focus and meaningful accessible names.

## Visual system

Tailwind CSS 4 and shadcn/ui are the selected UI foundation for KAN-26. The Next.js app uses its Turbopack CSS loader, imports Tailwind from the root stylesheet and defines a small set of semantic CSS-variable tokens for shadcn components. Add shadcn components when a real interaction needs them; do not generate a component catalog in advance. Keep dependencies for iconography and animation out until needed.

Shared layouts own the common page structure. Feature pages should compose these primitives rather than create parallel layouts. Keep provider branding and credentials out of source; the Clerk publishable key is public configuration, while its secret is server-only.

## Acceptance

For each frontend increment, verify direct navigation and refresh on nested routes, signed-out redirect, loading and empty states, small and wide viewports, keyboard focus, accessible names and browser console errors. Add Playwright coverage for user-critical flows; use axe checks for new interactive pages. Component tests should be introduced when repeated UI behavior justifies them.
