---

name: design-system
description: Decide ownership and evolution of Home OS visual foundations, primitives, patterns and templates for an accepted real consumer.
---

Read `docs/design-system.md` and `docs/frontend.md`, inspect existing consumers and primitive APIs, and use installed framework guidance when framework behavior changes.

1. Identify the accepted journey and real consumers before proposing a token or component.
2. Keep low-level controls in `components/ui`, reusable neutral compositions in `components/patterns`, generic states in `components/feedback`, shell in `components/layout`, product behavior in `features`, route composition in `app`, and authorized reads in `server`.
3. Reuse existing controls when semantics fit. Define accessible names, keyboard/focus, error/pending/disabled, responsive behavior and reduced motion for new interactions.
4. Validate semantic token pairs for contrast and keep status understandable without color. Use localized/tabular numbers where useful.
5. Render actual consumers in a browser. Distinguish prototype evidence from Next/OpenNext Worker acceptance. Keep fixture builders in test support and outside production import graphs.
6. Avoid catalog generation, package additions, remote fonts, animation frameworks and duplicate review tooling without a demonstrated need and explicit architectural decision.

Stop if the product direction is not accepted or no real consumer exists. Output ownership, variants/states, evidence and trade-offs. Do not implement a visual redesign when the task is only discovery or planning.
