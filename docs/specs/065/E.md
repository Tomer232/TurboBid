# 065E · Editable listing card and publication

## Goal

Show one accurate draft card and publish exactly the approved version. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies D. Scope is web seller + listing text.

## Functional requirements and interfaces

L-5–8/11/15/17, Q-17/20, DJ-4. Each paragraph below is required.

With terms and photo show card even while review finishes. Include cover, automatic make/model/year title or manual title, trim if known, km, opening ₪, duration, private reserve if set, short description and up to three distinct verified highlights. Prefer safety, parking and equipment. Respect model vs vehicle scope. No VIN, plate or evidence images in buyer copy. Generate both languages via /listings/text once per relevant input change. Keep factual fallback on failure.

Reuse typed edits for terms. Extend listing text request and internal counterpart with optional bounded edit instruction and current localized copy. Preserve existing limits and clients. Ground output in server facts. Text cannot alter terms. Combine terms and copy in one revisioned patch. Preserve untouched manual edits. Ignore stale generation. Explain unsupported claims. Update same card. Regenerate affected contracts.

Only פרסום למכירה on saved ready card can POST /sell/drafts/{id}/complete then /listings/{id}/submit. Lock edits. Revalidate revision, ownership, terms and existing gallery gates. Reuse listing.created and status polling. Show checking until live then link. Read back destination/status before retry. Changed content requires fresh approval. Recover converted drafts without another conversion.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

E1. “תוריד ל־42,000 ותדגיש את מערכות הבטיחות” updates both. Test manual title, unsupported claim, failed generation and late response. Public title, terms and cover match.

E2. Zero submits without click. Double click, stale revision, pending photo, lost conversion reply, check_failed and retry never create duplicate auctions. Verify photos alone suffice with typed km.

## Out of scope and open implementation decisions

No public detail redesign. Builder owns highlight order.
