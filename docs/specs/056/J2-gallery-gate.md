# 056J2 · Keep unrelated photos out of every public surface

Read [the brief](README.md), [delta](requirements.md) and [J1](J1-photo-evidence.md). Implements PHOTO-1–5, L-5–8/11, C-2/20, D-1/2, U-4, NF-2/6/12/17/24/26/28. Course §§3–6, 8–9.

## Current behavior and goal

`photos.py` accepts up to eight 5 MiB JPEG/PNG photos. Public byte access depends on listing status. `listings.py` checks presence at submission. A UI-only check would leave direct uploads, direct image URLs and edits of already-live galleries unprotected. Make the server the authority.

## Interfaces and lifecycle

- Preserve existing upload/delete routes. Validate bytes, ownership, size and count. Accept normalized phone images from K. Gallery and private licence/odometer/document paths remain separate. The latter retain their existing checks. Require immutable IDs and keep pending objects private. Add owner-only review status to seller reads and the upload response, including revision, per-ID status, reason and suggested action. A seller-only retry operation for a failed revision is idempotent.
- Proposed owner endpoints are `POST /api/v1/listings/{id}/photos/review-retry` with the gallery revision and `PUT /api/v1/listings/{id}/photos/order` with the revision and complete ordered ID list. The first ID must be an accepted exterior. Reject duplicates, missing IDs, other listings' IDs and stale revisions with typed errors. A reorder never alters image identity or forces fresh inference. Keep evidence revision separate from display order. If a review arrives during reordering, apply it only to the identical evidence set and preserve the current order.
- Model states as queued, reviewing, accepted, needs_reference, unclear, rejected or unavailable. Persist decision codes against immutable IDs and the exact vehicle/gallery/reference revision. Maintain staged and last accepted public gallery membership separately. Never replace bytes behind a previously public ID. Keep rejected content out of all public serializers, cards, gallery, direct delivery and caches. Authorized previews use private/no-store. Check before honoring an ETag.
- Enqueue on upload or material change using current worker/outbox. Coalesce a multi-select into one review after the upload batch settles. Start within 2 s of the last completed file. One J1 call per distinct stable evidence revision, reuse successful identical observations for C-20. Retry transient failures only under existing bounded policy. Repeated status reads, reorder-only changes and identical duplicate delivery trigger no extra calls. Reject late results under a listing lock. Re-evaluate dependent details when the anchor disappears. Compare legible plate transiently in code.
- Reject `POST /api/v1/listings/{id}/submit` atomically with 409 `photo_review_pending`, `photo_review_unavailable`, `photo_reference_required` or `photo_replacement_required` and affected IDs when any included file lacks approval or no reference survives. Preserve existing `photo_required` for zero files. Revalidate the same accepted revision before going live. Lock or reject gallery mutation during checking. No direct path around the gate.
- On a live listing, keep the last accepted public set during a proposed change. Promote only an approved complete set atomically. Never remove the last accepted exterior without a valid replacement. A rejected addition stays seller-only. C-20 retains its separate evidence rules and public badge meaning. Never downgrade a badge based solely on an uncertain vision result.
- Preserve existing published inventory on migration as explicitly legacy, without labeling it newly verified. New drafts and resubmissions require full review. A change to an older live gallery requires validation of the proposed set. No automatic paid historical scan. Never expose staged objects on rollback. Hold mutations if old readers would expose them.

## Batch 6 ownership and shared interface

The service and browser assignments start from the same accepted batch 5 revision in separate checkouts. These names settle the proposed interface above. Both sides use the existing listing prefix and snake case. No new service or dependency.

| Owner | Files and proof |
|---|---|
| J2 service | Listing, worker, migration 0039 after 0038, their tests and configuration, listing OpenAPI, service fixtures and `changelog.d/feat-056j2-gallery-gate.md`. Own J2.1–4 through the API, queue and public read paths. No web or agent edits. |
| J2 browser | Only web, including the mock, bilingual catalogues, client types, tests and `changelog.d/feat-056j2-gallery-ui.md`. Own both existing seller surfaces and the visible J2.1–4 cases. No service, migration or OpenAPI edits. |

### Owner responses

Add `gallery_review` to the owner detail response and successful upload response. When enabled, always include this object, even for an empty gallery. Keep existing upload fields and DELETE 204. The owner detail is the canonical refresh route. A live car's normal `photos` still shows its public set. Use the separate owner object for the proposed order and private previews. No public or unrelated response carries review fields.

| Field | Meaning |
|---|---|
| `revision` | Opaque nonempty string identifying the evidence set, stable across reorder. |
| `order_revision` | Nonnegative integer version of the proposed order. Reject edits with obsolete versions. |
| `ready` | Boolean. Only true when every proposed image is accepted, there is a surviving reference and the first image is an accepted exterior. This concerns gallery eligibility alone. |
| `legacy` | Boolean for an existing published gallery with no new proposal and no per-image decisions. Show the existing photos without a verified label. Use an empty items array until there is a proposal. |
| `items` | Full proposed array in display order. Each item has `id` and `url` as in PhotoRef, `status`, `role`, `reasons` and `action`. |

Use the seven status codes above. Role is `reference`, `exterior`, `detail` or `none`. An accepted reference is an exterior. Reasons are an array of J1 v2 reason codes including listing's plate veto. Action is `none`, `replace`, `retake`, `add_reference` or `retry`. For queued and reviewing use role and action `none` and empty reasons. For unavailable use role `none`, empty reasons and action `retry`. Never send plate readings, raw model text, object keys or internal evidence to the browser.

### Commands and recovery

- Use the existing upload and remove commands. Retry with POST `/listings/{id}/photos/review-retry` and JSON `{"revision":"…"}`. Reorder with PUT `/listings/{id}/photos/order` and JSON `{"revision":"…","order_revision":1,"photo_ids":["…"]}`. Both return 200 with the current gallery review object directly. Duplicate retry of the same outstanding job cannot start a second job. For a stale mutation return 409 `gallery_changed`. Invalid sets return 422 `validation_error`. Use the submit errors above for blocked cover or evidence, with affected IDs in `photo_ids`. Read canonical detail again on stale answers. Do not silently retry a mutation against a newer version.
- Keep public caching safe across edits. Check membership before returning bytes or 304. Never drop a still-public object when removing a staged entry. A closed auction cannot promote a pending proposal. Exercise the event cover and recent publications in addition to normal reads. Preserve existing immutable event snapshots without granting byte access to withdrawn objects.
- Support the existing deployment with new reviews disabled by default. Missing or null review data is compatible with an unchanged older server. A listing already under review must stay protected through a settings change. Keep the accepted public set and refuse unsafe writes or submission until a compatible service can process them. Never use the switch to promote staged bytes. In tests enable the new path with mocked providers only.
- In both seller views show per-photo progress, specific localized recovery, retry and accessible cover/order controls. Preserve other uploads, documents, title, terms and typed edits. Refresh while pending with bounded polling, cancel obsolete reads, and reconcile by immutable ID after upload, delete, retry and reorder. Never submit on retry or automatic refresh. An unavailable status or failed refresh after entering the new flow cannot enable submission. Keep legacy form recovery and chat-first selling. Phone conversion, intake files and navigation cutover remain with 059G/I.
- Service fixtures under `services/listing/tests/fixtures/gallery_review/` must include owner detail, upload, retry, reorder, blocked submit, legacy and public examples. The browser owner mirrors this interface in its isolated mock. Compare both implementations with the generated contract and repeat the combined local journeys before 059G. Keep live review disabled pending real-image approval and measurements.

## Handoff from J1

Consume the corrected [v2 contract](J1-photo-evidence.md) at `POST /internal/v1/photos/review`. Keep agent internals in agent-service. Validate the wire format against the generated agent OpenAPI and the versioned fixture in `services/agent/tests/fixtures/gallery_review_v2_example.json`. Keep v1 available to its existing callers. The gallery gate must never fall back to aggregate-only approval.

- Build `vehicle.licence_paint` only from the accepted licence using 028 normalization. Use null for absent, staged or ambiguous evidence. Include effective licence evidence in the review identity. Never send expected plate digits to the agent.
- Validate version, exact revision, complete unique photo IDs and reference relationships before using any decision. Compare each reliable primary plate transiently against the normalized vehicle plate. Veto a mismatch even on an otherwise accepted photo. A required reading needs a positive match. Discard digits immediately and keep observations and raw responses out of logs, outbox, durable summaries and public serializers.
- Remove vetoed references before evaluating support. A dependent photo with no surviving explicit support needs a reference. Another unrelated reference elsewhere in the gallery cannot rescue it. Require at least one surviving reference and a complete accepted set before promotion. Map paint indices to the submitted immutable IDs before applying a later display order. Never reuse vetoed observations as accepted paint evidence.
- Verify the listing code with both single-field omissions, no make or model, a recorded repaint and a third unrelated colour, a wrong plate on the only supporting reference, two references with only one vetoed, and a changed revision while a reply is pending. The J1 test helper only simulates these decisions.
- Include the [J1 gallery consistency cases](J1-photo-evidence.md#consistency-of-the-accepted-gallery--d947b2d) in J2.1. With a valid reference and two mutually contradictory secondary photos, keep both unclear IDs private and block submission. Reordering or retrying the same result cannot clear the hold. After removal of one peer, require a fresh decision for the new evidence set. A late approval for the old set cannot publish a removed photo. Keep the previous public gallery intact during an edit. Use J1 decisions without reimplementing model-family matching in listing.

## Acceptance

1. **J2.1** Every J1 row propagates to correct per-ID status in both form and chat. One bad image among eight blocks submit. Replace just that file, preserve the other seven and all draft fields. Remove it instead and valid remaining set can proceed.
2. **J2.2** Test direct submit, simultaneous uploads, ninth photo, forged MIME, oversized file, owner versus unrelated session, direct GET/conditional GET, edit while checking, deleted/replaced reference during review and duplicated delivery. Zero stale promotions or unauthorized bytes.
3. **J2.3** Exercise live edit success, failure, pending closure, legacy edit and rollback. Confirm cards, direct URL, detail and thumbnails always agree on public membership. No public new-listing event on gallery changes.
4. **J2.4** Provider outage leads to recoverable status, never silent acceptance. Retrying the same request produces one accepted revision. Report queue delay, model calls, terminal times and safe cleanup of failed uploads. Keep NF-12 p95 ≤90 s for submission with five documents.

Builder owns migration layout, debounce implementation and worker scheduling using existing services. No permanent external storage addition or blanket badge changes. Any extra model call per evidence version needs explicit cost review.
