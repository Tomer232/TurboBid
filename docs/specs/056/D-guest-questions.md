# 056D · Private questions before registration

Read [the brief](README.md) and [delta](requirements.md). Implements ASK-1–3, U-1/2, Q-1–8/13–15, N-3/4, I-10, NF-3/13/18/25/26. Course §§3–6, 8–9.

## Goal and baseline

Guests can investigate a live car without creating public content. Currently `questions.py` handles authenticated Q&A, seller relay and private auction snapshots. Specs 047, 049 and 054 define scope, tab context and live auction facts. This is a proposed amendment to U-2 and Q-1/4/5 for private guest reads. Preserve all existing signed-in eligibility and moderation.

## Interface and flow

Use A's guest reservation with `Purpose.question` before model work. Release the database connection before waiting for the shared model gate. Count retries consistently and never run a second model attempt automatically. Recheck A1 and A3 with the actual preview route. Keep authenticated Q-8 accounting separate.

- Add `POST /api/v1/listings/{listing_id}/preview-answer` for guest text under existing input bounds and A. Return a typed private result with status, sentences, safe citations, language, listing ID, evidence revision and server time, or the existing private auction snapshot. No public question ID. Only use the live listing's current buyer-safe evidence and the same guards as signed Q&A. No other listing context. Auction values use deterministic current server state with zero model calls.
- Return answered, partial, unknown, declined and retryable error states distinctly. For missing evidence say “This listing doesn't say.” Never tell a guest the seller was notified. Keep a question and its answer only in the current tab's in-memory conversation, isolated by listing and session. No public rows, seller work queue, notification, indexing or persisted guest transcript. Anonymous quota counters and masked traces carry no message body.
- On an eligible answered question offer **Publish question**. On a relevant unanswered part offer **Ask the seller**. Explain sign-in, public visibility and potential forwarding before acting. Keep only that chosen text in B's return intent. After login revalidate listing, scope and eligibility, show an editable preview and require a separate Publish or Send. Submit once via existing authenticated `POST /api/v1/listings/{listing_id}/questions`. Use the fresh server outcome, which may now have evidence. Preserve existing partial-answer, refusal and disclosure rules. No automatic relay on return, repeated callbacks or cancel. Never publish private auction snapshots, comparisons or declined content.
- Do not claim a successful send until acknowledged. Handle 404/closed, listing changes, sign-in failures, 429 and 503 with localized recovery. Do not send a stale reply to a newly selected car. Never derive identity from the anonymous guest cookie.

## Acceptance

Exercise [ADR 015's failure rules](../../adr/015-demo-contracts.md) using E's corpus on both signed and guest paths. Inject empty and malformed replies after a seller-tool proposal, off-topic questions, uncited prose and ordinary evidence gaps. Check public list, seller queue, events, history, translation and indexing. A failed or declined attempt produces no public entry, relay or retry side effect. Preserve the eligible insurance and genuine missing-fact paths. Test deliberate retry with the input retained and verify repeated Enter cannot duplicate a submission.

1. **D1** Guest asks a documented question, sees an exact opening citation, switches cars mid-response and returns. Verify no appearance under the other car. A second browser, public Q&A, seller inbox and notification tables see no change.
2. **D2** Missing, partial, off-topic and insurance questions have distinct honest outcomes. Confirm no relay before Send. Test cancel, duplicate return, own car, expiry, new evidence and closure while signing in. One explicit eligible Send yields at most one public question and one corresponding relay.
3. **D3** Current price before and after another bid uses auction data, not original list price. Blank, instructions to bid, cross-car requests and hidden evidence never make a mutation. Run E's paired cases.
4. **D4** p95 ≤8 s end to end, same five-step and token limits as logged-in answers, no extra model step for guest mode. 503 and 429 keep the draft for deliberate retry. No raw content in analytics.
5. **D5** Answer privately, select Publish, sign in and stop before confirming. Other visitors see nothing. Explicit confirmation publishes exactly once under the authenticated identity. Cancel, Back, refresh and replay never publish.

Builder owns shared read-path factoring. No anonymous public posts, new seller mailbox, agent write tools or sign-up wall on browse.
