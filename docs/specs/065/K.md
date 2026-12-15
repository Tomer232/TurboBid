# 065K · Enable and rehearse the complete journey

## Goal

Prove a single uninterrupted Hebrew demo locally and make the intended configuration reproducible. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies E J. Scope is integration.

## Functional requirements and interfaces

DJ-1–9, NF-12/13/19. Each paragraph below is required.

Inspect SELLER_DRAFTS_ENABLED end to end. It defaults false. Wire the existing switch into the local demo configuration and document the exact eventual release setting, rollback, service startup and mock targets. Verify disabled behavior, legacy forms, resumed private drafts and real gallery policy. Do not change deployed settings, weaken checks or introduce a demo-only success path.

Add one focused mock browser journey using existing fixtures and an isolated clock. Signed-in sale → price during lookup → photos → typed km → editable preview → publish → checking → live → Buy → student search → visible car question → different car → pronoun bid → confirm → refreshed cards. Use a distinct seller for bid target. Add a small variant with licence and meter, and a first-turn question from untouched home. Verify actual request IDs, ordering and counts.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

K1. Record cumulative times against 0:00 start, 1:40 live, 2:10 results, 3:10 questions and 3:40 bid, with 4:00 ceiling as rehearsal target. Separate mocked timings from unknown live performance. Seed no invented production inventory. Provide private preflight checklist for available plate, supported photos, evidence-backed visible answers, price headroom, second owner and auction time. Rehearsal reset uses isolated local data only. Never delete live records.

K2. Report blockers, measured local times, exact revision, flags and logs. Run only these scenarios and changed configuration checks. Recheck affected journey after final design and coordinate required release checks once.

## Out of scope and open implementation decisions

No deployment or visual redesign. Builder owns fixture reuse and test organization.
