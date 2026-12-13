# 056 · Product requirements and proposed amendments

[Dispatch and baseline](README.md) · [Rehearsal](rehearsal.md)

This is the requirements delta for the Wednesday 16 December 2026 demo. It records Tomer's product decisions from 13 December. [ADR 015](../../adr/015-demo-contracts.md) resolves the shared contracts. The [queue](../../next-steps.md) governs scheduling. Current production rules stay in force until the relevant changes are reviewed. All IDs are required for the full requested experience. M verifies the integrated candidate. Priorities and ordering appear in the dispatch table.

## Access matrix

| Action | Guest | Signed-in participant | Owner of the listing |
|---|---|---|---|
| Browse, search, view evidence, read published Q&A, see new listings, choose a watch | Yes | Yes | Yes |
| Type a plate and inspect the public registry card | Yes | Yes | Yes |
| Ask privately about a live car | Yes, no public side effects | Preserve existing private auction and comparison behavior, label public submission | Preserve existing own-listing restrictions |
| Publish Q&A or contact a seller | Sign in, review, explicitly confirm | Existing eligible authenticated flow | Reply to incoming questions only |
| Sell, save a seller draft, attach files, submit | Sign in and resume | Yes, subject to limits | Manage own listing only |
| Bid | Sign in, review latest minimum, confirm | Eligible live auctions only | Never on own car |

Choosing a watch or reading an announcement never requires an account. A participant uses one account for buying and selling. Buyers without photos can stop at lookup or sign in to save a draft. No fabricated gallery or mandatory licence to browse.

## Functional requirements and proof

| ID | Requirement | Test owner |
|---|---|---|
| CAP-1 | Thirty visitors on one public network can use the main paths concurrently. | A1, M8 |
| CAP-2 | Guest budgets are independent with bounded aggregate protection. Preserve signed limits. | A2, A4 |
| CAP-3 | AI degradation leaves browse, lookup and bidding usable. | A3, E11 |
| AUTH-1 | Google registration and returning sign-in coexist with email and a single account identity. | B1, B2, B4 |
| AUTH-2 | Protected actions return to the exact car, language, amount or selected text with no automatic write. | B3, G2, D5 |
| AUTH-3 | Cancellation, expiry and blocked identity provider have clear recovery and no account mix-up. | B2–4 |
| PLATE-1 | Look up a normalized plate before sign-in, without creating a listing. | C1 |
| PLATE-2 | Show reliable registry facts and all supported missing/invalid outcomes. No VIN in public results. | C2, C4 |
| PLATE-3 | Sell this car resumes with one validated vehicle and respects open listings. | C3 |
| ASK-1 | Guest questions use the current listing privately, with evidence and no relay. | D1, D3 |
| ASK-2 | Publishing and seller contact require sign-in and a separate deliberate confirmation. | D2, D5 |
| ASK-3 | Unknown, partial, declined and temporarily unavailable are distinct. | D2–4 |
| AI-1 | Preserve bilingual intent and hard search constraints without accidental writes. | E1, E5, E8, E12, E16 |
| AI-2 | Substantiate claims with applicable evidence, correct vehicle, dates and source scope. | E2–4, E9, E10, E15 |
| AI-3 | Protect private data, isolate instructions and constrain every tool/action. | E5–7, E13 |
| AI-4 | Report measured failure handling, quality, latency, cost and coverage. | E11, E13–15 |
| LIVE-1 | Emit only committed public changes, each with stable identity and replay. | F1, F2 |
| LIVE-2 | All visible price surfaces follow accepted bids and reconcile stale data. | F3, G1 |
| LIVE-3 | Disconnect, sleep, close and recovery preserve the correct price and history. | F2, F4, G3 |
| LIVE-4 | Pulse a changed accepted price green and slightly larger for half a second, with accessible alternatives. | G1, G4 |
| LIVE-5 | Confirmation, simultaneous bids, cap and seller/leader restrictions remain correct. | G2, M4 |
| NEW-1 | Every first transition to live produces one public announcement, independent of account notifications. | F1, H1–2 |
| NEW-2 | All new listings is the guest and signed default. No blocking dialog or stolen focus. | H1, H4 |
| NEW-3 | Deferred, grouped and recent entries are usable by late arrivals. | H2–3 |
| NEW-4 | View, dismiss, mute and return preserve activity and language. | H3–4 |
| MATCH-1 | One optional free-text question sets an editable watch after review. | I1, I5 |
| MATCH-2 | Reuse bilingual typed criteria. All explicit conditions apply, including price boundaries. | I1–3 |
| MATCH-3 | Empty inventory can still be watched. Invalid requests do not change the watch. | I4–5 |
| MATCH-4 | Match without additional inference at publication. No hardcoded Audi exception. | I3, I6 |
| PHOTO-1 | Every gallery file has a decision. Require a clearly identifiable exterior. | J1.1–5 |
| PHOTO-2 | Check car, make, model, paint and any reliable main plate, accounting for aliases and uncertainty. | J1.2–7 |
| PHOTO-3 | Permit supported details only. Block unrelated, contradictory, unclear or unevaluated images. | J1.4–7, J2.1 |
| PHOTO-4 | The server publishes only the accepted gallery revision across reads, edits and retries. | J2.2–4 |
| PHOTO-5 | Phone upload, conversion, thumbnail status and single-file correction preserve good work. | J2.1, K3 |
| SELL-1 | One evolving listing in chat with clear terms. Existing form sessions have a recovery path. | 059E–I, K1–2 |
| SELL-2 | Save without photos, resume and publish only when ready. | K2–3 |
| SELL-3 | Separate optional evidence from gallery, preview buyer-visible content and keep reserve private. | K1, K5 |
| SELL-4 | Honest progress, retry, correct badges, one publication and direct auction link. | K4–5, M3 |
| UX-1 | Every interactive control has a tested purpose and reachable outcome. | L1 |
| UX-2 | Concise bilingual copy preserves important evidence, warnings and next actions. | L2–4 |
| UX-3 | Real phones, keyboards, RTL, accessibility and projected laptop remain usable. | G4, L2–3 |
| UX-4 | Two timed complete runs, one per language, including audience and failure recovery. | M6–10 |

## Amendments to reconcile before building

| Existing requirement | Intended change |
|---|---|
| U-1/2/7, Q-1/4/5/8, 024 SW-4 | Add Google, public preview and private guest answers. Publishing or contacting a seller stays authenticated. Retain existing public Q&A semantics on authenticated submission. |
| B-7, N-6–8 | Make pushed public bid changes primary, retain polling for recovery. Public listing announcements are transient in-site discovery events. They never create SNS subscriptions or personal mail. |
| L-11, C-20, 029, NF-17 | Add per-image admission separately from badge scoring. One bounded review per stable gallery revision, reused for paint evidence. Declare any added model cost. |
| NF-16, 015 FB-1 | Raise the acceptance load from 20 to 30 audience members plus host coverage and separate guest and aggregate rate budgets. |
| W-1–5/8–13, I-1–13, 049 | Guest entry points, one optional watch, preserved language and intent, compact copy and ordinary projected product. |
| NF-13–15, R-6/7, NF-22–29 | Preserve existing performance, evaluation, observability and privacy bars. Additional gates are listed in M. |

## Proposed course-spec text for the corresponding design PRs

Use compact replacements in the four-page course view when the corresponding behavior is implemented. Recheck length and keep the course view aligned with the accepted contracts.

- **§3 User flow.** Visitors search, look up a plate, ask privately and follow new listings. Email or Google sign-in resumes selling, bidding, publication or contact. Sellers review an identified exterior, optional documents and auction terms before submission.
- **§§4–7 System.** Listing-service owns identity, approved gallery revisions and committed auction events. The web client follows price and publication changes, recovering through snapshots. PostgreSQL and existing services remain the system of record.
- **§8 AI.** The existing parser turns one optional request into watch conditions. Code matches new listings. Vision reviews every gallery photo against the registry and matching exterior. Unclear files require correction. Answers use permitted evidence for the current vehicle.
- **§9 Tests.** Exercise concurrent bidding, private guest questions, gallery admission, stale delivery and thirty audience clients on one network. Verify HE/EN journeys on phones and desktop and report live AI accuracy separately from controlled tests.

No design is represented here as already deployed. Normal auction economics, optional reserve, seller limits, account ownership, no autonomous bidding, existing badges and real-data rules remain unchanged.
