---

name: architecture-review
description: Review a proposed or completed Home OS change for ownership, dependency direction and current architecture contracts. Use when a change crosses packages, layers or domain boundaries.
---

Read `docs/architecture.md` and the nearest `AGENTS.md` sections relevant to the diff. Trace actual imports and runtime entry points; compare the patch with current contracts, not proposed future patterns. Check ownership, dependency direction, server/browser separation, authorization boundaries and whether an abstraction has real consumers. Report only actionable findings with file and symbol evidence, severity and a concrete failure mode. Do not edit files or convert roadmap proposals into current requirements. If no issue is found, state the inspected scope and limits.
