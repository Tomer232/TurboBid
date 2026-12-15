# 065I · Answer and compare without leaving results

## Goal

Answer about an identified car while retaining the buyer’s results and scroll. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies H. Scope is web Q&A.

## Functional requirements and interfaces

Q-1–5/13/14, DJ-7. Each paragraph below is required.

Consume H ask/compare. Bind immutable ID to each turn, fetch current public detail, reuse existing listing Q&A permissions, /listings/{id}/questions, answer polling, source links and seller handoff rules. Keep question independent by expanding only the resolved subject, never treating prior assistant text as evidence. Preserve guest/private behavior and existing public question semantics. Show compact vehicle identity in answer. No navigation required. Do not open a new search.

Use existing comparison table and public facts for resolved IDs in order. Indicate missing values. Distinguish automatic headlights from automatic high beams. Respect trim and model scope. Never infer number of seats from vehicle class. Keep source quotes intact. Late answers attach only to original turn, never reset later focus.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

I1. Mock yes, no and unknown light evidence, seat count and a pronoun follow-up. Check exact ID, language, sources, no duplicate question, no detail navigation and unchanged results.

I2. Test oldest reply arriving last, closed car, guest sign-in, seller-owned listing, missing comparison facts and a two-car comparison followed by ambiguous “it”.

## Out of scope and open implementation decisions

No new retrieval pipeline. Builder chooses inline presentation.
