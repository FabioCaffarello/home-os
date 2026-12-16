# Frontend

Use the existing React 19, Vite 8 and React Router library-mode SPA. Cloudflare's current framework guidance recommends React Router as a library for SPAs; its Worker framework integration does not currently provide SPA mode. The product has no material SEO or server rendering need, so framework SSR would add a second server rendering path without a current benefit.

## Structure and routing

- Keep browser code in `apps/web/src/client` and Worker code outside that tree.
- Define pages and authenticated layouts through React Router. Route checks improve navigation only; every private API must independently authenticate and authorize.
- Give pages explicit loading, empty, denied and recoverable error states. Do not show provider or database errors directly.
- Keep profile identity attributes sourced from Clerk. Do not persist a second editable copy without a product requirement.
- Build mobile-first layouts that continue to work at desktop widths. Preserve semantic landmarks, keyboard operation, visible focus and meaningful accessible names.

## Visual system

Tailwind CSS 4 is available through the Vite plugin. Prefer a small set of semantic tokens and reusable components over long utility strings or a premature component framework. Add shadcn/ui components selectively when an actual interaction benefits from them; do not generate a component catalog in advance. Keep dependencies for iconography and animation out until needed.

The existing shell owns the shared header, primary navigation, account control and page width. Feature pages should compose these primitives rather than create parallel layouts. Keep provider branding and credentials out of source; the Clerk publishable key is public configuration, while its secret is a Worker secret.

## Acceptance

For each frontend increment, verify direct navigation and refresh on nested routes, signed-out redirect, loading and empty states, small and wide viewports, keyboard focus, accessible names and browser console errors. Add Playwright coverage for user-critical flows; use axe checks for new interactive pages. Component tests should be introduced when repeated UI behavior justifies them.
