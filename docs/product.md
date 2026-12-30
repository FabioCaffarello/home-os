# Product direction

## Purpose

Home OS coordinates shared household life so people can make decisions, understand responsibilities and resolve practical work with less repeated administration. The product supports autonomy, transparency and privacy for households with two or more members. It should help people finish a task and leave, rather than encourage more time in the app.

## Principles and boundaries

- A household administrator does not gain automatic access to every member's private information. Access is explicit, purpose-bound and checked by the application at each private entry point.
- Agreement, participation, expense visibility and household membership are distinct. A role or household membership does not itself grant financial access.
- Collect only information needed for an agreed decision. Do not require salary storage or turn restricted benefits into fungible monetary balances.
- Avoid monitoring, rankings, task scores and interaction patterns that create pressure or conflict.
- Do not make documents, advanced maintenance, bank integrations, payment execution, generic automation or in-product AI priorities for the next product stage.

## Capabilities and sequence

These are accepted product priorities. They are not a claim that the capabilities already exist.

| Capability   | Need                                                                        | Initial outcome                                                                    | Boundary                                                                                      |
| ------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Início       | Find a real decision or commitment that needs attention                     | Resolve an authorized pending decision or see that no action is needed             | A projection of authorized state, not a generic activity feed                                 |
| Finanças     | Understand shared expenses, who paid and each participant's allocated share | Record and explain one realized shared expense with frozen participant allocations | Agreement terms do not define expense rules. No salary or automated payments                  |
| Compras      | Coordinate recurring household purchases and avoid duplicate effort         | Share a list and mark an item purchased                                            | List audience is explicit and separate from access to expense data                            |
| Rotina       | Coordinate a simple responsibility when a real need is shown                | Agree who will do what and when                                                    | No score, monitoring or automatic assignment                                                  |
| Agenda       | See relevant dates and commitments                                          | Project dates already owned by authorized capabilities                             | Do not introduce a generic calendar domain without demonstrated need                          |
| Casa         | Enter the correct household and manage people and agreements                | Preserve explicit household selection and authorized membership operations         | Selection is not authorization; admin role does not imply financial access                    |
| Planejamento | Coordinate planned acquisitions during a move                               | Distinguish planned, agreed and purchased items                                    | A planned estimate is not a realized expense; linking or creating an expense must be explicit |
| Documentos   | Recover a household record when needed                                      | Deferred                                                                           | Revisit only with retention and per-document access rules                                     |

Finances is the strategic first priority. FM-01 implements realized shared expenses, one fully paid payer, explicit participants and frozen allocation facts. It does not implement balances, settlements, corrections, refunds, budgets, recurrence, salaries or benefits. A shopping and planned-acquisition slice may precede later finance work if it delivers earlier value during a move and can be scoped independently. The financial domain and its authorization contracts are delivered incrementally under their own Jira work; this product contract does not authorize wider finance scope.

## Information architecture

The approved product structure is Início, Finanças, Compras, Rotina and Casa. Agreements has one canonical destination, with contextual links from Casa and Finanças. Agenda starts as a projection of existing commitments. Início focuses on relevant decisions and actions. The current shell uses compact desktop navigation and a fixed bottom navigation on mobile, selected in DE-04 after responsive evaluation. Production navigation must show only implemented, authorized routes. Revisit mobile placement only if concrete ergonomic or accessibility evidence warrants it.

## Financial Management: accepted FM-01 semantics

FM-01 records a civil occurrence date in the frozen `America/Sao_Paulo` timezone. The server resolves confirmed Agreement versions against that day; if multiple versions overlap it, the person must choose the version and the server validates the choice. Agreement-based expense allocation stores the exact version and frozen terms. Equal and custom allocations are explicit per-expense exceptions and do not alter the household agreement. The author must be the single payer. The author and all participants must have exact memberships active both at registration and on the occurrence date; retroactive records for ended memberships are excluded from FM-01. Household administrators do not gain financial visibility through their role.

FM-01 supports BRL, bounded positive amounts, unique explicit participants and exact deterministic cent allocation. It records a declared realized expense, not a bank-verified payment. It has no aggregate balance, settlement, correction, refund, future commitment, budget, recurrence, salary storage or benefit balance. Those remain separate product decisions and future slices. In particular, don't collapse realized expense, allocation, obligation, payment, reimbursement, future commitment, budget, restricted benefit and household agreement into one concept.

## Outcome evaluation

Use voluntary, small-sample task walkthroughs and compare against a participant's account of their existing process. Candidate signals include time to record a real example, independently explaining who owes whom and why, completing a task without assistance, repeated manual steps eliminated, and privacy incidents. Treat all targets as hypotheses. Do not add invasive analytics or infer population-level outcomes from two people. Any real-data pilot requires the operational and authorization gates in Jira, including KAN-52.
