# ADR 015 · Shared contracts for the audience demo

13 December 2026 · Architecture for the planned build. [Dispatch order](../next-steps.md) · [Requirements delta](../specs/056/requirements.md) · [Selling](013-chat-first-selling.md)

## Context and authority

Existing search limits key guests by address, the question route can forward to a seller, and polling can miss intermediate bids. Thirty guests may arrive together. The new design handoff also depicts older behavior. One implementation per boundary keeps the clients consistent. This record specifies the target changes to the requirement IDs in the delta. The implementing PR updates the corresponding rows of requirements and the course view before each change takes effect. All other rules stand.

## Decisions

### Access, intent and answers · U-1/2/7, Q-1/4/5/8, I-6/10, NF-16

**14 December clarification** · The private session check tells the web client whether to offer Google via `X-Google-Sign-In` (`enabled` or `disabled`). Keep the response body and single bootstrap request unchanged. Skip Google requests when unavailable. The first account authenticated in the initiating browser owns the pending return. A subsequent account switch invalidates it. The browser must discard any late result after a switch, cancellation, expiry or a newer action. See [B server and browser checks](../specs/056/B-google.md).

- Demo A owns the guest cookie and atomic quotas. Use its ceilings for local tests. M8 needs 60 searches + 30 questions + 15 watch parses = 105 guest model requests and 30 lookups in the healthy wave. Run failure experiments on a reset isolated clock or include them in the measured totals. The 180/address and 300/global hourly ceilings are limits, not permission to spend. Signed Q-8 remains 30 per listing and 100 total per user per hour.
- Demo A supplies `GET /api/v1/sessions/current` for the browser's single session check. Return 200 and `{ "user": UserOut | null }` with private, no-store caching. Only an authenticated session gets a user. Give a guest a distinct signed HttpOnly cookie, reusing a valid one. The cookie identifies a quota bucket only and cannot grant account access. Never expose its value in the response body. Keep the protected `GET /users/me` and sign-out contracts unchanged. Demo B wires SessionProvider to this read via `/api/listing/sessions/current`, replacing the anonymous 401 on normal page load. A service failure must remain distinguishable from a successful guest response.
- Demo B owns one return mechanism for both email and Google, bound to the initiating browser, with 10-minute maximum lifetime and one consumption. Actions are sell, bid, publish question or contact seller. Restore only the selected action for review. Authentication performs zero domain writes. A guest who chose Sell sees the revalidated car and confirms Sell while signed in. A signed-in confirmation creates or resumes the one private intake. Never replay the handoff as a command. Cancellation leaves a usable preview. After account change discard private state.
- Demo D owns guest preview-answer. No new public question, translation event, seller relay, public ID or stored transcript. Even an insurance question can only offer an eligible next action. Publish or Send requires the signed review step and a fresh result. 059D owns answer content and buyer-safe projections. Only a stored and acknowledged relay qualifies as sent. 056 owns fixed seller-facing lines in the page locale on both owner surfaces. Preserve the question and cited content in their original language. Use the seller-only suggested document once, never on a buyer surface. Interpret SV-2 and AC-3 against **post-059D** behavior. A seller reply starts blank. 057 translates only eligible persisted human text under its visibility rules. Clearing an account or changing a listing invalidates pending private renders.
- Keep the public plate lookup from Demo C as the sole read. 059H owns both entries. The plate may travel to that API, never into browser navigation, history, shared links or logs. Filter private identifiers at the server. Show 060's optional, dated model context from the same response without promoting it to evidence about a car. A lookup or new vehicle invalidates previous facts.

### Distinguishing missing evidence from failures · AI-2–4, Q-2–5, NF-3

E11 takes precedence over the malformed-final fallback in 031 PA-9 and AC12. Empty provider output, malformed JSON, an invalid final schema or an answer claiming success with no usable sentence text is a retryable failure. Use the existing `503 ai_unavailable` with positive `Retry-After`. Even a previous `ask_seller` tool call is only a proposal. A failed attempt never authorizes publication, seller notification or a document suggestion. A signed request can retain its private failed status. Keep typed text for deliberate retry.

E8 off-topic requests and unsupported actions must be declined or rejected without a public question or seller work. An attempted answer consisting entirely of uncited prose cannot establish that evidence is missing. Decline it without relay. A valid explicit `not_provided` for a relevant missing fact remains eligible under the signed flow. Preserve the insurance rule in ADR 010, valid partial answers and QB-5 for genuine evidence questions with attempted citations that fail verification. E screens output and D tests public visibility, seller work and actual side effects on both routes. No new outcome, model call or automatic retry.

### Draft, photos and publication · L-5/11/18, C-20, NF-17, NEW-1

```mermaid
flowchart LR
  P[Public lookup] --> S[Signed Sell confirmation]
  S --> D[Private intake]
  D --> R[Review terms and complete once]
  R --> T[Normal private draft]
  D --> V[Per-image gallery review]
  T --> V
  V --> G{Exact set approved?}
  G -->|No| X[Replace or defer privately]
  G -->|Yes| U[Explicit submit on complete draft]
  U --> C[Document and listing checks]
  C -->|First live commit| F[One public event]
```

- 059E supplies the automatic title to every consumer, including event titles. 059F owns one UUID, revision and replay rules. 059G promotes that same ID only after explicit review and complete numeric terms. A missing photo can still leave a normal private draft. Draft creation, completion and submission are three different operations.
- Demo J1 assesses the stable set in one vision generation. J2 owns the revision gate and normal listing's staged membership. 059G adapts the same gate to intake files. The vehicle, immutable photo IDs and material evidence define review identity. Ordering and conversion alone cannot trigger another generation. Order is separately versioned and the first photo must be an approved exterior at submission. Preserve original evidence timestamps. No synthetic values. Never use a private document as a gallery photo.
- Early **gallery review** is permitted while entering terms. Only explicit submit starts **listing and document checks**. 059I owns phone conversion, camera, deferrals and corrections. Demo K1 tests chat first, photos before terms, plus recovery of pre-existing form sessions. Keep the normal owner route and legacy recovery until cutover. J2's early API tests use existing clients, repeat them in 059I/J against the complete chat.
- Withhold publication on uncertainty, mismatched revision or unavailable checks. Legacy public galleries stay legacy until changed. A live edit preserves the last approved public set. Only the first committed live transition creates an announcement. On deletion invalidate recent entries, links and public bytes. An old stream record cannot restore a deleted listing, expose its cover or become a new banner.

### Public change feed · B-7, N-6–8, LIVE-1–5, NEW-1–4, MATCH-1–4

Choose a same-origin SSE read backed by a transactionally ordered Postgres log. The existing outbox continues to deliver internal jobs. Polling remains the recovery path. Shared, unordered queue delivery alone cannot provide ordered replay to each browser. One cursor per visible tab and no stream per card. Demo F owns the producer, proxy, retention, schemas and examples. G owns the only web connection, H consumes it and I compiles the watch.

| Contract | Frozen for F, G, H and I |
|---|---|
| Envelope | Opaque string cursor, event type as in F, UTC ISO 8601 committed_at and UUID listing_id for domain events. Bid IDs are UUIDs. Control events use cursor and server_time. Use integer NIS, UTC timestamps and existing public outcome codes. |
| Replay | F's events and publications routes, at least 30 minutes of replay. Initial snapshot and high-water cursor, exclusive newer-than cursor for catch-up, separate older-page token. No old toast on first open. On expiry reset and reload. Reconnect by cursor, deduplicate bids by ID and publication by listing ID. |
| listing.live | F's public localized titles, cover reference, revision, opening price and end time. Include match version 1 with nullable body_type, make_code, model_family_code, year, fuel, gearbox and seats. Codes are canonical strings shared with find, never localized labels, guessed trim or 060 cohort identifiers. Year and seats are integers. No raw listing DTO, plate, private reserve or account ID. |
| Vocabulary | Body uses sedan, hatchback, station, suv, mpv, coupe, convertible, pickup, van, other. Fuel uses petrol, diesel, electric, hybrid_petrol, hybrid_diesel, lpg. Gearbox uses automatic or manual. Follow listing models and parity fixtures. Missing facts fail constrained matches. |
| Watch | I adds purpose=watch to find, with no sale intent or search mutation. Strict price bounds convert to whole-shekel inclusive ranges. A required unsupported condition rejects the watch and preserves the last mode. Exact seats must never silently become a minimum. Evaluate against opening price, never later bids. All, Matches only and Mute affect banners only. Unknown projection versions expose the recent list with a warning. |
| Recovery | Canonical listing and bid history win. Refresh private leadership separately. Pause during hidden state, catch up on return. After stream failure poll every 5 s while visible. No extra model calls per event, no optimistic winner, no banner on recheck or closure. |

### 13 December amendment · Match v1 fuel parity

The two Toyota fixtures on `3707524` both project `hybrid_petrol`. Only the record whose original fuel was petrol also matches a plain petrol search in 050.2. A browser receiving only this one code cannot reproduce both answers. Preserve the current search and the canonical fuel value. Before the first release of v1 add one nullable public enum field `also_matches_fuel` to the match object. Emit `petrol` or `diesel` only when the registry supplies that base fuel and drive evidence additionally qualifies it as the corresponding hybrid. Otherwise emit null. No raw drive code, new storage column or per-viewer lookup.

For inclusion, intersect the requested values with both non-null codes. A directly registered hybrid matches a hybrid request only. For exclusions follow 048 B042 and 050.2. Excluding a base engine also excludes its hybrids. Excluding a hybrid excludes both sources of that hybrid. Missing or contradictory fuel cannot satisfy a fuel constraint. Preserve the stricter unknown-fact rule in a watch, including exclusion-only watches. Keep the original public event schema version because no consumer has shipped. Accept an absent additional field on old stored events as null.

### Consequences and release

The full load gate is **30 guests plus host plus buyer observer** and 200 local listings. F's smaller test is an intermediate measure. M8 owns integrated timing. B3, A1, E12 and J2.1 have dependent clients. Test their upstream contracts with fixtures, then repeat end to end in D, H, I, 059J and M as applicable. Do not require a downstream PR to merge first.

Keep new guest costs, live gallery calls and provider configuration disabled until approved and measured. Local proof uses stubs and real isolated Postgres. Never cut over to an incomplete seller path, expose pending files to an old reader or claim a live pass from local checks. Recover through a compatible reader with new writes off. Only Tomer changes scope or spending.
