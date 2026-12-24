---

name: code-review
description: Perform an independent, read-only review of a Home OS diff for defects, security and missing acceptance coverage. Use before integration when a second reviewer adds assurance.
---

Review the actual diff against its base and the stated acceptance criteria. Do not edit files. Start with concrete defects, ordered by severity, and cite the changed file and relevant symbol or lines. Check failure paths, authorization, secrets, data/migration safety, dependency boundaries, staging or workflow semantics, and whether tests prove the claimed behavior. Avoid style-only comments, speculative risks and issues outside the diff. If there are no findings, state the examined range and remaining limits.
