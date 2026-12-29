# Design language

## Direction

The approved direction is Varanda refined with Compasso's operational discipline. This is one visual language that changes composition to fit the task, not two themes. The prototypes are references for hierarchy and behavior, not pixel specifications.

The interface should feel calm, domestic and clear. Editorial typography and a warm light palette can establish identity. Frequent forms and financial comparisons use restrained type scale, aligned tabular numbers and concise rows. Prefer meaningful whitespace and dividers. Use a card only when a boundary helps a task. Avoid decorative badges, generic template dashboards, gradients without purpose, icon-only navigation and unnecessary motion.

## Foundations

The light Varanda palette and type roles are implemented in `apps/web/src/app/globals.css` as semantic CSS custom properties and Tailwind 4 theme values. They share one identity across product areas. `docs/frontend.md` remains the engineering and component-ownership contract.

| Semantic role      | Reference                    | Use                                                    |
| ------------------ | ---------------------------- | ------------------------------------------------------ |
| `background`       | `#FAF7EF`                    | Main page surface                                      |
| `card` / `popover` | `#FFFEFA`                    | Raised content and overlays                            |
| `foreground`       | `#203E36`                    | Main text                                              |
| `muted-foreground` | `#57635B`                    | Supporting text and placeholders                       |
| `primary`          | `#963E25`                    | Main action and selected emphasis                      |
| `secondary`        | `#EEEADD`                    | Quiet grouping and secondary controls                  |
| `muted`            | `#F1EEE5`                    | Subdued surface                                        |
| `accent`           | `#F5E9DF`                    | Hover and warm interactive emphasis                    |
| `border`           | `#D3D4C7`                    | Decorative separation; never the only control boundary |
| `input`            | `#57635B`                    | Perceptible control boundary                           |
| `ring`             | `#1158AE`                    | Visible focus indicator                                |
| `destructive`      | `#97202B` / white foreground | Destructive action and error emphasis                  |
| `success`          | `#E8F2EA` / `#24563C`        | Semantic status pair                                   |
| `warning`          | `#F6EDD8` / `#624811`        | Semantic status pair                                   |
| `info`             | `#E9F0F4` / `#2F586F`        | Semantic status pair                                   |

The pairs below were calculated from the sRGB equivalents of the rounded OKLCH values. They are a design check on these fixed light-theme pairs, not an automated conformance result. `border` is deliberately low contrast because it is only a divider. A status must include readable text and must not rely on color alone.

| Foreground / surface              | Contrast |
| --------------------------------- | -------: |
| `foreground` / `background`       |   10.9:1 |
| `muted-foreground` / `background` |    5.9:1 |
| `primary-foreground` / `primary`  |    6.5:1 |
| `input` / `background`            |    5.9:1 |
| `ring` / `background`             |    6.5:1 |
| `ring` / `secondary`              |    5.8:1 |
| `destructive` / `background`      |    7.7:1 |
| `accent-foreground` / `accent`    |    8.4:1 |
| `success-foreground` / `success`  |    7.4:1 |
| `warning-foreground` / `warning`  |    7.3:1 |
| `info-foreground` / `info`        |    6.6:1 |

### Typography

Use the browser's system sans stack for body, controls and operational pages. `font-display` uses the platform serif stack for the public landing's major heading, where editorial character helps establish identity. Both stacks are local system fonts; no remote font request, binary asset or extra dependency is introduced. Platform rendering can vary, so browser review remains required.

| Role          | Token                           | Size / line height  | Guidance                            |
| ------------- | ------------------------------- | ------------------- | ----------------------------------- |
| Display       | `text-display` + `font-display` | fluid 40–60px / 1.1 | Public identity and welcome context |
| Page title    | `text-page-title`               | 30px / 1.25         | Modest operational page headings    |
| Section title | `text-section-title`            | 18px / 1.4          | Group headings                      |
| Body          | `text-body`                     | 16px / 1.6          | Main copy                           |
| Label         | `text-label`                    | 14px / 1.4          | Form labels and eyebrows            |
| Caption       | `text-caption`                  | 12px / 1.4          | Dense supporting metadata only      |

Use `tabular-nums` for values that need column alignment, including the existing agreement percentages. Keep the current localized formatting and domain values unchanged. Do not introduce an amount-specific type role before a real financial consumer exists.

### Space and interaction

Use Tailwind's existing 4px-based spacing scale, content widths and responsive breakpoints rather than a second spacing vocabulary. The shared radius remains 12px with the current smaller control radii. Cards use a border and surface without a default shadow; overlays may retain elevation to clarify layering. Keep primary controls at 44px or higher where their current size allows. Button variants retain their public API and now distinguish hover and pressed states; Input retains visible focus, invalid and disabled states. Reduced-motion rules remain in the global stylesheet.

The general success, warning and information tokens establish semantic color pairs, but no new Alert variants or status components were added without a current consumer. Existing Button, Input, Card, Badge, Alert and PageHeader APIs remain the source of composition.

`components/patterns/text-field` is the shared labeled text-input composition used by Household creation, Household name editing and invitation admission. It keeps the label and optional supporting/error message visually and programmatically associated with the native `Input`. Consumers retain their field IDs, values, validation results, focus behavior and Server Action state. Agreements participant controls keep their feature-owned checkbox/percentage layout because their paired controls and semantics are distinct.

## Composition and state

- Shell keeps household context, identity and implemented primary destinations available without hiding the page task. Desktop uses compact inline navigation; mobile uses a fixed bottom navigation with the same implemented destinations. The bottom bar reserves safe-area space and the page content leaves room below it. Reassess placement only if measured usage, destination count or keyboard/screen-reader ergonomics show a concrete problem.
- Overview starts with the most relevant real decision. Empty means a successful read with nothing to do. Loading, unavailable and denied remain distinct.
- Collections favor readable rows and clear scope. Details show state, consequence and history. Forms use persistent labels, field-linked errors, preserved input on expected errors and an accessible recovery path.
- Decisions explain current state, proposed state and effect before an explicit action. Proposing terms never implies consent. Confirm, reject and withdraw use distinct wording. Destructive actions identify the target and consequence and offer a safe cancellation path.
- Feedback is textual and announced when needed. Focus moves to a useful heading after navigation and returns to the invoking control after a dismissed overlay. Respect reduced motion.
- Values, participants and actions displayed to a client come from authorized server presentation contracts. The browser does not determine access, eligibility, financial calculation, effective version or transition.

### Protected application shell

The protected layout composes the brand link, implemented primary navigation, authorized household context, sign-out control and the main landmark. It remains a Server Component and acquires the household selection presentation through server composition. `AppNavigation` owns only the active route affordance. Desktop places it inline in the header; mobile places it in a fixed bottom bar, with a minimum 48px link height, safe-area padding and matching bottom space in the page content. The navigation lists only operational routes (`/app`, `/app/household`, `/app/agreements`); planned product areas are not links.

The household context shows the complete selected name with wrapping. When a single available household is already selected, the display is read-only. If no household is selected, the user can choose among the available memberships, even when there is only one. With multiple memberships, a native select and explicit submit action request a change through the existing authorized Server Action; a preview identifies the target before submission. Client state represents only the pending selection. The server remains authoritative and `router.refresh()` reloads the selected context after success. An unavailable or inactive selection renders a neutral status without displaying a stale household name. Do not pass the selection mechanism or membership list to any unrelated route or feature.

Keyboard order follows the DOM: skip link, brand, primary links, context controls when present, then sign-out. The skip link targets the main landmark. The mobile bar is fixed to the viewport; page content must retain sufficient bottom padding so focused controls and content are not obscured. Keep the desktop breakpoint and mobile presentation aligned with browser evidence; do not duplicate navigation links as concurrent desktop and mobile menus.

## Ownership and evolution

Keep low-level accessible controls in `components/ui`, reusable app-neutral compositions in `components/patterns`, generic recovery states in `components/feedback`, cross-route shell in `components/layout`, and product behavior in feature modules. Route composition remains in `app`; authorized acquisition and business decisions remain server-side. Promote a shared component only for a real repeated consumer or stable independent contract. Reuse existing Button, Card, Input, Alert and Badge when their semantics fit. Add only a primitive justified by an accepted journey. Do not prebuild a catalog or introduce a design-system package.

A visual change starts from an accepted task and authorized state, then reviews existing consumers, renders in a browser, checks keyboard and responsive behavior, updates focused evidence, and passes the applicable repository and Worker gates. Prototypes and component labs do not establish production acceptance.
