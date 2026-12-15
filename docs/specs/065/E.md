# 065E · Editable listing card and publication

## Goal

Show one accurate draft card and publish exactly the approved version. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies D. Scope is web seller + listing text.

## Functional requirements and interfaces

L-5–8/11/15/17, Q-17/20, DJ-4. Each paragraph below is required.

### Approved Claude Design handoff · 15 Dec

Use the [15-inch seller draft artboard](https://claude.ai/artifact/Es285xChbzyo2cfP22aoaj#artboard-2d62e18c2b8c). Preserve the compact desktop footprint (about 560 × 286 CSS px at 1440 × 824), mirror in Hebrew and wrap naturally on narrow screens. Use the current draft throughout. Seven days is automatic.

Populate one card progressively. One 4:3 gallery cover with photo counter, bold make/model/trim/year or edited title, km and gearbox, ownership count and type, opening price once, private reserve only if set, two trust badges, up to five distinct verified feature bubbles, duration and one lavender Publish action in the footer. Show a short ready message above it once ready. Use neutral badges when evidence is insufficient, processing only during real checks and earned results only from actual calculations.

Prioritize distinctive equipment and performance alongside safety. When supported, show horsepower, 4×4, sunroof, adaptive cruise and blind spot monitoring. Expose optional normalized model sunroof and drivetrain via SpecHighlights from the matched catalog under ADR 016. Preserve model scope. Omit unknowns and duplicates. No marketing paragraph, VIN, plate or evidence images on the card. Generate bilingual copy for the published listing via /listings/text once per relevant input change. Keep factual fallback on failure.

Reuse typed edits for terms. Extend listing text request and internal counterpart with optional bounded edit instruction and current localized copy. Preserve existing limits and clients. Ground output in server facts. Text cannot alter terms. Combine terms and copy in one revisioned patch. Preserve untouched manual edits. Ignore stale generation. Explain unsupported claims. Update same card. Regenerate affected contracts.

Only פרסום למכירה on saved ready card can POST /sell/drafts/{id}/complete then /listings/{id}/submit. Lock edits. Revalidate revision, ownership, terms and existing gallery gates. Reuse listing.created and status polling. Show checking until live then link. Read back destination/status before retry. Changed content requires fresh approval. Recover converted drafts without another conversion.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

E1. “תוריד ל־42,000 ותדגיש את מערכות הבטיחות” updates both. Test manual title, unsupported claim, failed generation and late response. Public title, terms and cover match.

E2. Zero submits without click. Double click, stale revision, pending photo, lost conversion reply, check_failed and retry never create duplicate auctions. Verify photos alone suffice with typed km.

E3. Compare the ready state against the artboard at desktop size. Verify Hebrew RTL, narrow layout, no clipped features or hidden composer, and the same card after edits.

## Out of scope and open implementation decisions

No public detail redesign. Builder owns highlight order.
