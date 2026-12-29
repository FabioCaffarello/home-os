# Design language

## Direction

The approved direction is Varanda refined with Compasso's operational discipline. This is one visual language that changes composition to fit the task, not two themes. The prototypes are references for hierarchy and behavior, not pixel specifications.

The interface should feel calm, domestic and clear. Editorial typography and a warm light palette can establish identity. Frequent forms and financial comparisons use restrained type scale, aligned tabular numbers and concise rows. Prefer meaningful whitespace and dividers. Use a card only when a boundary helps a task. Avoid decorative badges, generic template dashboards, gradients without purpose, icon-only navigation and unnecessary motion.

## Foundations

The following are starting values for future implementation. Validate contrast and actual consumers before adding tokens to production. Existing `docs/frontend.md` remains the engineering and component-ownership contract.

| Role                  | Reference | Guidance                                                               |
| --------------------- | --------- | ---------------------------------------------------------------------- |
| Surface               | `#FAF7EF` | Primary light surface                                                  |
| Subtle surface        | `#EEEADD` | Grouping and secondary context                                         |
| Content               | `#203E36` | Primary text                                                           |
| Muted content         | `#57635B` | Supporting copy                                                        |
| Action                | `#963E25` | Primary action and selected state, with explicit text/shape            |
| Border                | `#D3D4C7` | Decorative separation only                                             |
| Control boundary      | `#57635B` | Inputs and controls need a perceptible boundary                        |
| Focus                 | `#1158AE` | Visible 3px focus outline with offset, validated against both surfaces |
| Error and destructive | `#97202B` | Pair with plain language and an explicit action label                  |

Use system sans-serif for body and controls, with an editorial serif for major headings where it improves recognition. Use tabular numerals for amounts and percentages. Keep recurring form headings modest. Start from 4px spacing increments, with common 8, 12, 16, 24, 32 and 48px steps. Keep content around 1140px maximum, use two columns only when both remain readable, and stack on narrow viewports. Target at least 44px interactive areas. Avoid remote fonts and animation dependencies without a measured benefit.

Contrast values above are visual references, not verified contrast claims. Before implementation, calculate each text, focus, control and status pair. Status must remain understandable without color. Financial charts require direct labels and an equivalent table; prefer rows over charts for the first settlement experience. Format examples using pt-BR (`R$ 1.234,56`, `37,5%`, `dd/mm/aaaa`). Distinguish civil dates from timestamps and show timezone for instants where it affects interpretation. Presentation does not change effective dates.

## Composition and state

- Shell keeps household context, identity and implemented primary destinations available without hiding the page task. Desktop compact navigation is approved as the primary hypothesis; mobile placement requires validation.
- Overview starts with the most relevant real decision. Empty means a successful read with nothing to do. Loading, unavailable and denied remain distinct.
- Collections favor readable rows and clear scope. Details show state, consequence and history. Forms use persistent labels, field-linked errors, preserved input on expected errors and an accessible recovery path.
- Decisions explain current state, proposed state and effect before an explicit action. Proposing terms never implies consent. Confirm, reject and withdraw use distinct wording. Destructive actions identify the target and consequence and offer a safe cancellation path.
- Feedback is textual and announced when needed. Focus moves to a useful heading after navigation and returns to the invoking control after a dismissed overlay. Respect reduced motion.
- Values, participants and actions displayed to a client come from authorized server presentation contracts. The browser does not determine access, eligibility, financial calculation, effective version or transition.

## Ownership and evolution

Keep low-level accessible controls in `components/ui`, reusable app-neutral compositions in `components/patterns`, generic recovery states in `components/feedback`, cross-route shell in `components/layout`, and product behavior in feature modules. Route composition remains in `app`; authorized acquisition and business decisions remain server-side. Promote a shared component only for a real repeated consumer or stable independent contract. Reuse existing Button, Card, Input, Alert and Badge when their semantics fit. Add only a primitive justified by an accepted journey. Do not prebuild a catalog or introduce a design-system package.

A visual change starts from an accepted task and authorized state, then reviews existing consumers, renders in a browser, checks keyboard and responsive behavior, updates focused evidence, and passes the applicable repository and Worker gates. Prototypes and component labs do not establish production acceptance.
