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

| Capability   | Need                                                                               | Initial outcome                                                                | Boundary                                                                                      |
| ------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Início       | Find a real decision or commitment that needs attention                            | Resolve an authorized pending decision or see that no action is needed         | A projection of authorized state, not a generic activity feed                                 |
| Finanças     | Understand shared expenses, who paid, each person's agreed share and how to settle | Explain one completed shared expense and an externally completed reimbursement | Agreement terms do not define expense rules. No salary or automated payments                  |
| Compras      | Coordinate recurring household purchases and avoid duplicate effort                | Share a list and mark an item purchased                                        | List audience is explicit and separate from access to expense data                            |
| Rotina       | Coordinate a simple responsibility when a real need is shown                       | Agree who will do what and when                                                | No score, monitoring or automatic assignment                                                  |
| Agenda       | See relevant dates and commitments                                                 | Project dates already owned by authorized capabilities                         | Do not introduce a generic calendar domain without demonstrated need                          |
| Casa         | Enter the correct household and manage people and agreements                       | Preserve explicit household selection and authorized membership operations     | Selection is not authorization; admin role does not imply financial access                    |
| Planejamento | Coordinate planned acquisitions during a move                                      | Distinguish planned, agreed and purchased items                                | A planned estimate is not a realized expense; linking or creating an expense must be explicit |
| Documentos   | Recover a household record when needed                                             | Deferred                                                                       | Revisit only with retention and per-document access rules                                     |

Finances is the strategic first priority. A shopping and planned-acquisition slice may precede financial recording if it delivers earlier value during a move and can be scoped independently. The first financial slice should cover a shared expense through an externally performed settlement, after financial semantics and privacy authorization are accepted. No financial domain implementation is authorized by this contract.

## Information architecture

The approved product structure is Início, Finanças, Compras, Rotina and Casa. Agreements has one canonical destination, with contextual links from Casa and Finanças. Agenda starts as a projection of existing commitments. Início focuses on relevant decisions and actions. The current shell uses compact desktop navigation and a fixed bottom navigation on mobile, selected in DE-04 after responsive evaluation. Production navigation must show only implemented, authorized routes. Revisit mobile placement only if concrete ergonomic or accessibility evidence warrants it.

## Product questions before financial data

Agree on expense date and applicable agreement version, rounding, membership changes, correction and history, partial and multiple payments, reimbursements across periods, recurrence, currency, and the visibility of descriptions, totals and participants. Separate realized expense, obligation, payment, reimbursement, future commitment, budget, restricted benefit and household agreement in user language and contracts. These questions are not resolved by the UI and do not define storage or APIs here.

## Outcome evaluation

Use voluntary, small-sample task walkthroughs and compare against a participant's account of their existing process. Candidate signals include time to record a real example, independently explaining who owes whom and why, completing a task without assistance, repeated manual steps eliminated, and privacy incidents. Treat all targets as hypotheses. Do not add invasive analytics or infer population-level outcomes from two people. Any real-data pilot requires the operational and authorization gates in Jira, including KAN-52.
