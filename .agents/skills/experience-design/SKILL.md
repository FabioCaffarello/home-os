---

name: experience-design
description: Specify or review a Home OS journey, navigation, interaction states or content before frontend implementation.
---

Use `docs/product.md` for accepted product direction, `docs/design-system.md` for accepted visual principles and `docs/frontend.md` for implementation ownership. Read the actual route, server presentation contract, feature action capabilities and relevant tests.

1. Map trigger, actor, preconditions, steps, decisions, minimum information and success.
2. Include empty, pending, validation, recoverable failure, denied, expired, invalid context, stale/conflict and destructive states that apply.
3. Make proposal, consent, effective state and history distinct. Never infer permission, calculation or transition in the client.
4. Define route/deep-link, back/return, focus, keyboard and narrow/wide behavior. Keep URL state navigable and non-sensitive.
5. Use natural PT-BR wording consistent with domain semantics. Separate observed findings from design hypotheses.
6. If visual hierarchy is uncertain, create a disposable local prototype with synthetic deterministic data, no auth, database, provider or product route. Open and inspect it in a browser before claiming evidence.

Stop if required product semantics or authorized application capabilities are missing. Report the gap instead of inventing a control or domain contract. Output a journey, state/capability mapping, key content and review criteria. Production changes require the relevant accepted Jira scope.
