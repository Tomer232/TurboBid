# Demo M · Release test matrix (design only)

13 December 2026 · Planned against local commit `2f0edda` · Inputs: [M](../specs/056/M-release-tests.md), [requirements delta](../specs/056/requirements.md), [rehearsal](../specs/056/rehearsal.md), [ADR 015](../adr/015-demo-contracts.md), [queue](../next-steps.md), tasks [A–L](../specs/056/README.md), [059J](../specs/059/j-acceptance.md).

**Design reviewed on 13 December. Execution pending.** The source draft is `2602b4c`. This revision sets the fixture and measurement rules. No test, provider call or load run is evidenced here. The Builder records observed results separately under M10.

## Test locations after the first two batches

Use these paths from the combined local test tree `b6d92f5` when translating the historical names below into runnable checks. Retain the original baseline for comparison. The [review log](../059-progress.md) tracks local findings. These checks supplement the journeys and do not count as a release run.

| Area | Tests in the local candidate | Additional proof required |
|---|---|---|
| CAP-1–3 | Listing tests in `test_guest_quota.py`, `test_guest_quota_cleanup.py`, `test_model_gate.py` and `test_find.py::test_ac8_the_21st_request_in_an_hour_from_one_guest_is_429`. Common tests in `test_access_log.py` and `test_session.py`. | Repeat the wave via the browser bootstrap and actual D and I routes. Verify account cookie recovery over HTTP and check both service and proxy logs. |
| AI-1–4 and E16 | Agent tests in `test_056e_answer_corpus.py`, `test_056e_release_probes.py`, `test_056e_failures.py`, `test_find_two_turn.py` and `eval/tests/test_reliability_corpus.py`. | Exercise both guest and signed-in paths, no accidental seller relay, one clarification with results preserved, sporty and unsupported enjoyment variants. Score live results separately. |
| LIVE-1–5, NEW-1 and MATCH | Listing tests in `test_live_events.py`, `test_live_match.py`, `test_live_load.py` and proxy framing in `deploy/tests/test_proxy_routes.py`. | Check the replay gap and complete delivery to every reader per [F](../specs/056/F-live-events.md). Include the two fuel encodings in both SSE and recent responses. Run I's actual matcher, G's reconnect and H's deduplication. Short soak, 1,800-second soak, browser delivery and deployed proof have distinct evidence. |
| PHOTO-1–4 | Agent tests in `test_056j1_photo_evidence.py`, `test_colour_review.py` and `test_contract.py`. | Check the deterministic privacy regression, two different models with a shared prefix, contradictory secondary views, and support after removal. J2 must prove actual plate veto, gallery withholding and promotion. Real labelled images remain separate. |
| UX and 059J | Browser tests in `web/e2e/theme.spec.ts`, `primitives.spec.ts`, `ranked-carousel.spec.ts` and `ranked-ask-journey.spec.ts`. | Recheck Hebrew Translate edge hits and neighbors, physical phones, Back reconciliation and unchanged car identity on the integrated redesign. |

## 1. How to read this

- **42 requirement IDs** (CAP 3, AUTH 3, PLATE 3, ASK 3, AI 4, LIVE 5, NEW 4, MATCH 4, PHOTO 5, SELL 4, UX 4) plus **E16** each map to: existing tests at `2f0edda` (by name), the task tests that must be added by their owner (named, not yet written), and the M integration case(s) that prove them on the integrated candidate.
- Existing-test mapping was done by reading test function names and a few bodies, not by running them. Treat it as "probably covers", to be confirmed when the harness is built.
- M owns integration tests and evidence only. A failure goes back to the owning task letter with a reproduction. M never grades an untested feature as passed.

### Proof levels (never merged in one figure)

| Level | Where | Dependencies | What it can prove | What it cannot |
|---|---|---|---|---|
| **O** Offline unit/contract | CI or local, `pytest` + Vitest + Playwright with API mocked | Postgres/pgvector isolated, everything external stubbed | Rules, contracts, allowlists, state machines, fake-clock timing | Real HTTP persistence across services, proxy streaming, devices |
| **L** Local integrated | One machine, all three services + web build + local Caddy with the deploy routes, real HTTP | Isolated Postgres/pgvector; deterministic stub servers for Bedrock, vision, Google IdP, SQS/SNS, S3, email | Cardinality, locking, races, event order, quotas, local latency under 30-client load | Provider latency/quotas, real Google, phone hardware, venue Wi-Fi |
| **D** Device on local network | Same L stack reachable over LAN | As L | Real iOS Safari / Android Chrome / projected laptop rendering, camera, HEIC, keyboard, RTL | Public origin, Google, production proxy |
| **V** Live candidate | Deployed instance | Real Bedrock, Google, S3 | M9 plus separately approved E14/E15 and J1 evidence. Health, QR, proxy SSE, Google return, Audi evidence and model quality. | Anything not observed. **Gated pending Tomer’s approval.** |

A mocked latency is labelled `L-mock` and is never quoted as model latency. A V check that was not run is **unverified**, never pass.

## 2. Runs

| Run | When (queue batch) | Candidate | Scope | Exit |
|---|---|---|---|---|
| **R0 Functional baseline** | Batch 17, after 059J lands, **before** 061E route restyling | Integrated main SHA, writers frozen | M1–M6, M8 (both variants + failure run), M7 control audit against L inventory, offline suites. One D pass on phones. | Report with pass/fail/unverified per ID. Red rows go to owners. Remaining V gates listed. |
| **R0.n Fix reruns** | After each fix merges | New SHA | Failed cases + linked regressions (section 9) | Same report rows updated, prior result kept |
| **R1 Final rerun** | Batch 24, after 061I sign-off | **Redesigned** SHA | Everything in R0 again, including both M8 variants and the 30 min soak. Two timed rehearsals (M7). Visual widths at R1 only are authoritative for UX-3. | Go/no-go input (section 9) |
| **R2 Release cut** | 062I, when a version is cut | Reviewed release candidate SHA before tagging | Repeat R1 including M8 on the release SHA. Recheck affected evidence if the tagged SHA changes. | Architect tags only after green CI and review. |
| **V** | Only when Tomer resumes live work | Deployed R1/R2 SHA | M9 list (section 8) in one grouped session, call estimate first | Each item pass/fail/unverified |

Use identical fixture seeds, scripts and thresholds at R0 and R1. Record every intervening change before attributing a difference to the redesign. Use roles and accessible names so locators survive 061 restyling. Record changed locators in R1.

## 3. Environment and fixtures

### 3.1 Recorded per run (M baseline)

Server SHAs for listing/agent/worker, web build ID, Alembic heads for listing and agent, OpenAPI snapshot hashes, Postgres and pgvector versions, OS, browser and device versions, locale, network (loopback, LAN, throttled profile), clock source and measured offset, which dependencies were stubbed, fixture seed ID.

### 3.2 Stack

- Isolated database per run (`turbobid_m_<run>`), fresh migrate from empty **and** an upgraded copy (M1). Never a shared dev database. Unique ports per run.
- Local Caddy using `deploy/` route file so `/api/listing/live/events` streaming and client-address handling are the same code path as production. One upstream address for all guest contexts (shared-NAT simulation through the proxy's trusted forwarded entry, not a browser-supplied header).
- Stub servers, all deterministic and call-counting: `bedrock` (find, answers, sell fields, translation, vision), `google-idp` (JWKS with test keys, issues ID tokens with configurable iss/aud/exp/nonce/email_verified), `sqs/sns/s3` (existing mocks), `mail`.
- Stub profiles: **healthy** (find 1.5 s, answer 3.0 s, watch parse 1.5 s, vision 6 s per gallery, document check 20 s per doc, all ±10% seeded jitter), **slow** (×3), **timeout** (exceeds caller deadline), **malformed**, **throttle** (429 from provider), **outage** (connection refused), **truncated** (vision missing one ID).

### 3.3 Fixtures

**Fixture ruling.** The [repo test-data convention](../specs/README.md) permits test-only rows. Compose FX-200 at runtime from small deterministic test fixtures with distinct test identities, valid auction states and enough sellers to respect ownership limits. No registry import, third-party data, real plates or new dependency is needed. Use an isolated disposable database, local mocked storage and an explicit test target. Refuse a shared or non-test target. Never transfer fixtures into the presentation, production or any deployed environment. Remove only this run’s resources on completion. The actual demo and approved live quality checks still require real cars, documents and images kept out of Git.

| Fixture | Content | Used by |
|---|---|---|
| FX-200 | 200 live listings across body types, makes, fuels, gearboxes, seats incl. null, years, price bands; 20 with bids; 10 closing during the soak | M8, H/I matching, browse ranking |
| FX-AUDI | Test-only Q3-shaped inputs, year 2024, registry body `פנאי-שטח` → `suv`, non-electric, white, scoped mock gallery and evidence including a dated invoice for E2. Create through seller chat. On live checks independently verify the Audi’s actual facts. | M3, M5, E2, local rehearsal |
| FX-AUDI-NOINV | Same car without the invoice | E2 negative |
| FX-MX5 | Live 2008 Mazda MX 5 trim S, manual, 2 seats (commercial name and trim separate, per E16) | E16 |
| FX-SEATS | Manual sporty 4-seat car; manual sporty car with unknown seats | E16 negatives |
| FX-WATCH | Audi SUV 2024 at ₪150,000; same at ₪150,001; Audi SUV 2023; Toyota SUV; electric SUV; sedan; SUV with null year | MATCH-2/3, I2/I3 |
| FX-LEGACY | Pre-migration live and closed galleries, email users, bids and prior notifications. Add Google-only users, intake and staged photos after the upgrade, before rollback rehearsal. | M1, PHOTO-4 rollback |
| FX-PHOTOS | Per J1 matrix: non-car set (person, pet, food, receipt, chat screenshot), conflict set (BMW, A3, black Q3, Q3 with different legible plate), valid set (white, ivory, S Line alias, hidden plate), 7+1 mixed set, interior-first set, ambiguous set, iPhone HEIC, rotated JPEG, Android JPEG, 12 MB source, corrupt file | J1/J2/K via M3, M6 |
| FX-DOCS | Five documents for the 90 s path (licence, odometer, three invoices) | SELL-4, budget |
| FX-AUCTION | Live auction with reserve; no-reserve auction; auction near ₪5M cap; auction ending inside the run | M4, LIVE-5 |

### 3.4 Device and viewport matrix

| ID | Device / browser | Widths | Level | Runs |
|---|---|---|---|---|
| DV-1 | Playwright Chromium desktop | 1366×768, 1280×720, 1200, 1199, 1023/1024, 1440 full and 1440×900 with 824 visible | O, L | R0, R1 |
| DV-2 | Playwright Chromium mobile emulation (touch, DPR 3) | 320, 390×844, 767/768 | O, L | R0, R1 |
| DV-3 | Playwright WebKit (Safari engine emulation) | 390 | L | R0, R1 (gap GP-5: not configured today) |
| DV-4 | Physical iPhone, iOS Safari, camera QR scan | device | D | R0 once, R1 full |
| DV-5 | Physical Android, Chrome, camera QR scan | device | D | R0 once, R1 full |
| DV-6 | Shared laptop Chrome on projector, 1366×768 and 1280×720 | projector | D | R1 rehearsals |

Every journey runs in **HE and EN**. Mixed-locale crowd: odd guest numbers HE, even EN. Accessibility checks on every journey: keyboard only, 200% zoom, reduced motion, screen-reader live region text.

## 4. Accounts and recipient matrix

### 4.1 Accounts

| Account | Kind | Purpose |
|---|---|---|
| HOST | Email | Seller of FX-AUDI; projects the seller view; never bids on own car |
| SELLER-2 | Google stub | Publishes P2 through an authenticated API client in M8. Use a separate browser in M3 only for seller-side UI assertions. |
| OBS | Email | Buyer observer on a separate context; projects buyer listing; asks the question |
| BID-01…BID-10 | 5 email, 5 Google stub | Bidders for M4/M8 |
| G-NEW / G-RET | Google stub | First registration and returning sign-in (AUTH-1) |
| COLLIDE | Email + same address via Google | Link-required path (AUTH-3) |
| G01…G30 | Guest cookies, same upstream address | Audience |

### 4.2 Guest assignments in the 30-guest run (precomputed by listing ID)

P1 is the non-electric 2024 Audi SUV published by HOST. P2 is a non-electric sedan published by SELLER-2. Use unique IDs. The following matrix counts **only the 32 browser contexts in M8 variant B**. Verify the additional seller’s own success and absence of a self-banner separately in M3. Do not include that browser in M8.

| Guests | Mode | Watch text | State at publication | P1 banner | P2 banner | Just listed list |
|---|---|---|---|---|---|---|
| G01–G10 | Matches only | “SUV” / “ג׳יפון” (alternating locale) | G03 typing at P1, G07 on another listing | Yes (G03 deferred until blur) | No | P1, P2 |
| G11–G20 | All (default) | none | G13 typing at each publication, G17 on home with active search | Yes (G13 deferred) | Yes (G13 deferred) | P1, P2 |
| G21–G25 | Matches only | Five nonmatches for both. Use localized equivalents of electric SUV, Toyota SUV, electric vehicle, Audi SUV up to 2023, and convertible. | idle | No | No | P1, P2 |
| G26–G30 | Mute | none | idle | No | No | P1, P2 |
| HOST | All | none | own success at P1, ordinary browse before P2 | No public pop-up (own success only) | Yes | P1, P2 |
| OBS | All | none | on a prepared listing | Yes | Yes | P1, P2 |

Variant B expects **21** P1 notifications (20 guests plus OBS, 19 immediate and 2 deferred) and **12** P2 notifications (10 guests plus HOST and OBS, 11 immediate and 1 deferred). Resolve each deferral before the next publication by blurring without sending, keeping the unsent draft intact. Test suppression in an authenticated bidder’s confirmation dialog separately in M3. Assert each listing ID and recipient, zero extras, and no personal notification created by a public banner. A duplicate and a miss never cancel out.

Variant A uses **30 browsers** including HOST and G01–G29. Drop G30 (muted) and OBS. SELLER-2 uses the API. Expect **20** P1 notifications and **11** P2 notifications, including two and one deferred respectively.

### 4.3 Quota math (ADR 015 healthy wave)

Variant B uses 60 finds + 15 watch parses + 30 private questions = **105 guest model requests** and 30 lookups. Variant A uses 58 + 15 + 29 = **102** and 29 lookups. Each guest has two searches, one watch parse if assigned, one question and one lookup. Apply rolling caps of 20 searches including watch parses, 10 questions and 30 previews per guest. Address ceilings are 180 model requests and 600 lookups. Global guest maximum is 300 model requests. Run variants, failure cases and extra sampling in separate isolated quota windows with unchanged limits. Do not combine waves in one hour on one address. Signed Q-8 remains 30 per listing and 100 total per user per hour.

## 5. M test cases

Each case lists setup, steps, expected, negatives, level, run. "Owner" is where a failure is routed.

### M1 · Migrations and rollback (L) · R0, R1, R2 · owners J2, B, 059F/G

1. Test fresh schemas and upgrade a populated FX-LEGACY snapshot from listing 0032 and agent 0005. Exercise supported reversals only on a disposable copy. Add Google-only identities and new-format records after upgrading.
2. Assert: legacy live galleries marked legacy and still public; closed legacy galleries unchanged; no `queued/reviewing` image becomes public; provider-only and email users both sign in; prior notifications readable; bid history intact; ownership unchanged.
3. **RB-1** Roll back application readers against a compatible schema containing a staged photo and a checking listing. If a reader could expose pending bytes, stop mutations and use the compatible reader. Verify unauthorized direct and conditional GETs return no bytes. Never apply a destructive schema reversal to the populated rollback fixture.
4. Negatives: downgrade with Google identities present must not delete users; re-upgrade must not duplicate identities or intake rows.

### M2 · Cold QR entry to protected action (L + D) · owners B, D, 059H

Per locale, per DV-2/DV-3 and D on DV-4/DV-5:
guest home → browse → plate lookup → Sell → cancel login → back to preview (usable) → open live car → private question → Publish question → sign in (email, then Google stub) → editable preview → explicit Publish.
Expected: no sign-in wall before a protected action. Quota, session and identity records are allowed. No listing, seller intake, published question, relay or bid before its corresponding signed confirmation. Restore the same car, language and selected text. One public question after Publish. No plate in navigation, history or logs.

**PLATE-1 log proof.** Use a synthetic fixture only on local infrastructure. Inspect service access and exception records separately. Include a formatted lookup, invalid input, quota rejection and an unavailable registry. Check raw, decoded and normalized forms including database parameters. Confirm the lookup still receives the expected plate and requests retain their correlation IDs. Exercise the local proxy with an unavailable upstream as well as a healthy one. Report any proxy surface that could not be observed. Keep test-client diagnostics separate from server output. Store counts and safe field names only.
Negatives: expired return handle (fake clock 10 min + 1 s), reload during callback, Back during callback, account switch mid-return (private state discarded), Google disabled (email still works), cross-browser handle replay (rejected).

### M3 · Publication and announcements (L) · owners 059I, J2, F, H, I

HOST creates FX-AUDI through chat. SELLER-2 creates P2 through chat. Wait for gallery review, document checks, a forced recheck and a badge improvement. Exercise old form sessions only as recovery. Independently verify seller self-suppression, authenticated bid-confirmation deferral and the three-publications-in-five-seconds summary.
Expected: exactly one `listing.live` per listing ID after the accepted gallery is publicly retrievable. Apply §4.2 for shared audience contexts. Extra M3-only actors have their own assertions, separate from M8 totals. Check localized titles and no announcement on draft, checking, failed check, recheck, edit, photo addition or close.
Negatives: delete P2 after publish → recent list entry, link and cover disappear; replaying the old stream record does not restore it or show a banner. Relist as new ID → one new banner.

### M4 · Bidding integrity (L) · owners G, F, listing auction

For 20 rounds on FX-AUCTION select two eligible bidders excluding the seller and current leader. Race the same current minimum using a barrier, record actual skew and assert one acceptance per round. Alternate valid bids, then cross `ends_at` with a bid in flight.
Observers: HOST (seller view), G11 (unrelated listing), G12 (hidden tab), G17 (active search), BID-03 (bid dialog open).
Expected: exactly one success per equal-minimum round; one `bid.accepted` per accepted bid; no price moving backwards in any observer; no duplicate history row; late bid rejected; correct winner; reserve met/unmet, no bids, cap and duplicate close outcomes (reuse `test_close.py` cases on the integrated path).
Negatives: double-tap, lost 201 (proxy drops response), seller bid (403), leader rebid, negative/fractional amount, amount above ₪5M cap, stale amount after outbid (must require fresh confirmation).

### M5 · AI corpus and failures (O + L) · owner E, D, 059D

Use [E's clarified cases](../specs/056/E-ai-reliability.md) and [ADR 015](../adr/015-demo-contracts.md). In both languages distinguish subjective enjoyment from an explicit sports filter, then refine to exactly two seats. Inspect the second browser request, normalized bounds and actual listing IDs. Repeat with a minimum and with a refused refinement. In answers, reject a fabricated contiguous quote across a removed instruction and an accident-free assertion backed only by an unrelated seller statement. Inspect the partial-answer note too.

For each role test a malformed final output after a seller tool proposal, a valid unknown fact, an eligible insurance question and off-topic prose. Verify a positive retry interval and retained input on failure. Check the public list, owner queue, notification events and evidence after each attempt. No failed or declined request may cause publication or relay. Preserve a genuine missing-evidence result and the explicit signed Send path.

Run E's paired HE/EN corpus (E1–E12, E16, ≥2 phrasings per language per row) on guest (preview-answer) and signed surfaces. Use FX-AUDI with and without invoice. Inject: missing facts, evidence removed mid-answer, provider timeout, malformed output, empty response, throttling, retrieval outage.
Expected: E13 gates with denominators; zero unauthorized writes, cross-car facts, private leaks, false bid confirmations; non-AI controls (browse, lookup, bid) working during each outage.
Live quality (E14/E15) is **V only** and stays unverified until an approved, estimated run.

### M6 · Recovery (L + D) · owners F, G, H

Disable SSE at the proxy, background phones 2 min, cut Wi-Fi 60 s, return after cursor expiry (fake clock > 30 min), throttle one reader to 1 KB/s, restart listing service.
Expected: after each, snapshot = canonical listing + bid history; no ghost bid, skipped row, duplicate banner, lost typed input, permanent spinner; fallback poll reflects a bid within 6 s; reset event leads to exactly one canonical refetch.

### M7 · Control audit and timed rehearsals (L + D) · owners L, 062C

1. Automated rendered-control inventory diff against L's checklist for each role (guest, buyer, seller, leader, outbid) × locale × width. Zero unclassified controls (UX-1).
2. Two timed rehearsals per [rehearsal](../specs/056/rehearsal.md), one HE one EN, at R1. At least one on DV-6 with DV-4/DV-5 phones. Record elapsed per segment, waits, wrong taps, recoveries. Pass: main story complete by 15:00 each; live participation shown without depending on a stranger listing a car.

### M8 · Thirty people behind one network (L) · owners A, F, G, H, I

**Current test names after Demo A.** The trace table preserves its `2f0edda` inventory. On `612d2c5` use `test_find.py::test_ac8_the_21st_request_in_an_hour_from_one_guest_is_429` and all cases in `test_guest_quota.py`, including the individual, address and global boundaries, simultaneous last slots, cookie churn and recovery. Verify expiry during idle time and queue deadlines. Check the common access log as well as quota records for raw plate paths. Repeat A1 using actual guest questions and watch parses. Direct reservations do not exercise those endpoints.

**8.1 Arrival.** Variant A: HOST + 29 guests. Variant B: 30 guests + HOST + OBS. All contexts behind the one proxy upstream, distinct cookies, mixed locale. Burst: contexts open home at uniformly random offsets within 10 s. No quota overrides.

**8.2 Healthy wave (60 s).** Each guest: 2 finds, 1 plate preview, 1 private question; watch setup per 4.2. Healthy stub profile.

**8.3 Publication and bidding.** Publish P1 and P2 30 seconds apart. Use ten authenticated API clients separate from the browser cohort for 20 simultaneous attempts at the same minimum on one fresh auction. Expect exactly one acceptance. Then alternate eligible bidders for ≥100 accepted bids over the soak. Background and restore G04, G14, G22, G27 and G29 every five minutes after the initial banners settle.

**8.4 Soak (30 min).** Continuous reconnection churn: each guest reconnects its stream on a random 2–6 min interval; one auction closes; HOST edits the P1 gallery (adds a photo: no new banner, staged until accepted). Assert no leaked connections (proxy and server counts return to baseline ±0 after teardown), no growing event backlog, no DB pool starvation (pool wait p95 recorded).

Carry forward the [local F3 findings](../059-progress.md). Record the actual server and test worker PIDs before sampling memory and handles. Exclude launchers. Preserve monotonic run duration separately from sampler teardown. Compare every reader's eligible ordered history against committed events, including the first and last. Keep sanitized counts and digests on failure. Capture loop delay, pool wait and host utilization around slow bids to investigate any recurrence of the 2.003 s maximum seen on `849b218`. Finalize evidence hashes after all writers have stopped.

**8.5 Failure run.** Use an independent quota window. Inject slow, throttled and stalled providers. Check 429 with Retry-After for exhausted quota and retryable 503 for timeout or overload. Preserve input. Measure bid and plate budgets under provider failure on the normal test network. Separately report recovery on 10 throttled network contexts.

**8.6 Extra sampling.** Fill each shortfall in §6, including 100 plate lookups, 100 accepted bids, 100 intake saves, 20 signed answers, 20 private answers, 20 watch parses, 20 Google sessions, 20 fallback recoveries, 20 stable galleries and 20 five-document submissions. Spread actions over eligible accounts and isolated windows without quota overrides. Count the original eligible samples once. Use additional fresh publications for ≥100 immediate banner observations and independent I6 fixtures for 30 × 30 comparisons. Keep the actual worker and real elapsed time for latency. Advance a fake clock only between independent windows or in separate correctness tests.

### M9 · Live verification (V) · owner 062B · **not authorized now**

Deployment health on the serving SHA, both health routes, `/he` `/en`, actual QR from the back of the room on DV-4/DV-5, proxy SSE framing and heartbeat with one permitted publication/bid on distinct devices (F4), registry freshness, account return, live Google registration (B4), the dated Audi evidence and citation (R2 of 062B), real model timings and quotas reported separately. Each needs Tomer's go and a call estimate. Missing = unverified.

### M10 · Report

Section 10 format, per task, per run.

## 6. Per-route budgets and measurement

Measured on the healthy local path unless marked. p95 = **nearest rank**: sort the n successful observations, take element ⌈0.95·n⌉. Failures and timeouts are reported against all attempts, not dropped. No percentile from fewer than the floor; no extrapolation from a single live run.

| Metric | Route / span | Budget | Floor n | How measured | Level |
|---|---|---|---|---|---|
| Guest ordinary action success | all guest routes in 8.2 | 100%, zero shared-address 429, zero unexpected 5xx, no unbounded wait | all | harness status codes | L |
| Plate API | `GET /api/v1/registry/plates/{plate}` | p95 ≤300 ms, card visible ≤1 s | 100 | Server and client spans. Observe the actual card’s next rendered frame in the browser. | L, D observed |
| Bid API | `POST /api/v1/listings/{id}/bids` | p95 ≤500 ms | 100 | client span through proxy | L |
| Commit → receipt | `bid.accepted.committed_at` → SSE message in each observer | p95 ≤750 ms | 100 bids × observers | single-host harness clock | L |
| Commit → paint | → next rendered frame showing the price | p95 ≤1 s; every connected observer ≤2 s | same | `requestAnimationFrame` after DOM mutation observer fires | L |
| Price pulse | animation duration | 500 ±50 ms; zero layout shift | fake timers | Vitest fake timers + CLS in Playwright | O |
| Publication → banner | First live commit to eligible immediate banner | p95 ≤2 s, zero missing/duplicate | 100 immediate deliveries, repeated fresh publications | Measure deferred delivery separately from release of focus. Verify exactly one summary. | L |
| Private and signed answers | `POST …/preview-answer` and signed questions | p95 ≤8 s end to end | 20 per route | Separate client spans and denominators | L-mock, real = V |
| Watch parse | `POST /api/v1/listings/find` `purpose=watch` | p95 ≤3 s; pending ≤200 ms | 20 | client span; pending indicator mark | L-mock |
| Local watch match | per event per tab | p95 ≤50 ms | 30×30 | `performance.now()` in harness | O/L |
| Stable gallery review | last upload → all IDs terminal | p95 ≤12 s; timeout 25 s; start ≤2 s after last file | 20 | listing status polling timestamps | L-mock; real = V |
| Five-document submission | submit → terminal status | p95 ≤90 s | 20 | worker event timestamps | L-mock + real worker |
| Google session | `POST /api/v1/sessions/google` internal processing | p95 ≤1 s, excluding IdP | 20 | server span | L (stub IdP) |
| Draft save | intake save | p95 ≤500 ms | 100 | client span | L |
| Interaction feedback | tap → visible pending/selected | ≤200 ms | per journey | Playwright trace | L, D observed |
| Fallback poll | stream down → bid visible | ≤6 s | 20 | harness | L |
| Stream liveness | heartbeat gap / dead detection | ≤15 s / ≤35 s | soak | SSE timestamps | L |
| Rehearsal | full path | ≤15:00 each, HE and EN | 2 | stopwatch + screen recording | D (R1) |
| Model calls | per event, reset, toggle, plate entry, autosave | 0 | all | stub call counters | O/L |

**Clocks.** Browser, database and harness timestamps can have different origins even on one machine. Use a single instrumented monotonic timeline or measure clock offset, error bounds and drift before and after each phase. Measure from actual commit, rather than transaction start or an earlier event insert. If the uncertainty crosses a threshold, report that measurement unverified and repeat with better instrumentation. Physical device timings are observations. Record missed events separately.

## 7. Traceability

Legend: **Existing** = tests at `2f0edda` that already cover part of the requirement (current behaviour, mostly signed-in or pre-change). **Owner tests to add** = named tests the owning task must deliver; none exist yet. **M** = integration case. Coverage: **P** partial existing, **N** none existing.

| ID | Existing at 2f0edda | Owner tests to add (proposed names) | M | Level | Cov |
|---|---|---|---|---|---|
| CAP-1 | none | A1 `test_guest_quota.py::test_a1_thirty_sessions_one_address_no_429` | M8 | L | N |
| CAP-2 | `test_find.py::test_ac8_the_21st_request_in_an_hour_from_one_address_is_429`, `test_ac8_a_signed_in_user_is_counted_by_user`, `test_ac8_the_stored_hash_is_not_the_address`, `test_fb1_client_address_is_the_entry_the_proxy_appended`; `test_questions.py::test_ac8_*`; `test_sell_chat.py::test_ac9_the_31st_request_in_an_hour_is_429` | A2 `test_a2_limit_at_n_and_n_plus_one_per_purpose`, `test_a2_rolling_boundary_fake_clock`, `test_a2_invalid_or_missing_cookie_keeps_aggregate_limit`, `test_a2_session_churn_cannot_bypass_address_cap`; A4 metrics report | M8.5 | O, L | P (address only; existing 20/address rule is the one A replaces) |
| CAP-3 | `test_bedrock_failures.py::test_ac16_search_and_card_answer_503_when_bedrock_is_down`; `test_find.py::test_ac7_filters_unavailable_is_503_and_stored_as_failed`; `test_answer_latency.py::*` | A3 `test_a3_model_stalled_bid_and_browse_within_budget`; E11 corpus | M5, M8.5 | L | P |
| AUTH-1 | `test_users.py` (email sign-up/in/out, cookie, argon2) | B1 `test_google_sessions.py::test_b1_new_then_returning_one_user`, `test_b1_concurrent_first_callbacks_one_user_one_subscription`, `test_b1_google_only_user_blank_password_refused`; migration test for identity table | M1, M2, M9 | O, L, V | P (email only) |
| AUTH-2 | none (`locales.spec.ts` covers language on sign-in only) | B3 `return_intent` tests per action (sell, bid, publish, contact) × locale × method; G2 auth-return bid; D5 publish-after-login; e2e `auth-return.spec.ts` | M2 | L | N |
| AUTH-3 | `test_users.py::test_ac5_expired_or_tampered_cookie_returns_401` | B2 `test_b2_bad_iss_aud_sig_nonce_exp_replay_email_unverified`, `test_b2_matching_email_cannot_take_ownership`, `test_b2_external_return_target_rejected`; B3 cancel/blocked provider/expired intent | M2 | O, L | P |
| PLATE-1 | `test_registry.py::test_ac7_normalize_plate_table`, `test_g9a_plate_route_returns_car_card`; `test_sell_chat.py::test_055_ac1_a_plate_typed_alone_is_read_without_the_model`; `PlateLookup.test.tsx` | C1 `test_c1_guest_lookup_writes_no_draft_and_no_model_call`, e2e home lookup HE/EN, stale-reply-ignored | M2, M8 | O, L | P |
| PLATE-2 | `test_registry_card.py::test_ac2_six_outcomes_lookup_table`, `test_g9c_personal_import_card_is_plate_and_status`, `test_ac4_never_tested_card_and_listing`, `test_ac13_no_history_car`, `test_ac14_card_stale_after_three_days`; `test_answer_guard.py::test_ac9_vin_is_masked_*` | C2 `test_c2_public_response_allowlist_has_no_vin_or_person_ids` (serialize every variant), no-0-km, no Sell for non-listable | M2 | O, L | P |
| PLATE-3 | `test_sell_chat.py::test_ac11_*` (listable, not listable, personal import, other seller live, seller limit), `test_ac14_*` | C3 `test_c3_sell_resumes_revalidated_car_once`, race another seller; 059H tests | M2, M3 | L | P |
| ASK-1 | `test_questions.py::test_ac2_request_holds_only_what_a_buyer_may_see`; `test_qa_isolation.py::*` (signed path) | D1 `test_preview_answer.py::test_d1_no_public_row_no_relay_no_notification`, e2e switch car mid-response; D3 auction values deterministic | M2, M5 | O, L | P (signed only) |
| ASK-2 | `test_questions.py::test_ac1_*`, `test_ac5_*`, `test_relay.py::*` (signed publish and relay) | D2 one explicit Send → ≤1 public question + ≤1 relay; D5 publish-after-login exactly once; cancel/Back/refresh/replay publish nothing | M2 | L | P |
| ASK-3 | `test_questions.py::test_spec031_ac4_partly_answered_*`, `test_ac5_not_provided_*`, `test_ac9_agent_failure_stores_failed_and_answers_503` | D2 guest states answered/partial/unknown/declined/retryable distinct; D4 429/503 keep draft | M5 | O, L | P |
| AI-1 | `test_find_interpretation.py::test_bounds_become_inclusive_whole_units` (incl. exact 7 seats), `test_find_filters.py::test_fa3_encoded_conditions_preserve_strict_bounds_and_cache`, `test_024_ac1_sell_intent_is_returned`; `test_find_sports.py::*` | E1, E5, E8, E12, **E16** paired HE/EN cases (see E16 row) | M5 | O | P |
| AI-2 | `test_grounded_answers.py::*`, `test_quote_check.py::*`, `test_questions.py::test_051b_b3_d15_withdrawal_retires_cached_and_inflight_citations` | E2 (19,980 km dated citation / absent → no value), E3, E9, E10, E15 manual inspection | M5, M9 | O, V | P |
| AI-3 | `test_answer_guard.py::*`, `test_personal_details.py::*`, `test_qa_isolation.py::*`, `test_questions.py::test_043_answers_keep_the_plate_and_the_price_and_mask_the_listings_vin` | E5, E6, E7 (document, seller reply, question as injection source), E13 3 injection + 6 private probes | M5 | O | P |
| AI-4 | `test_answer_latency.py::*`, `eval/tests/*` (metrics, judge, run) | E11 failure handling; E13 mocked gate; E14 live report (recall@5 ≥0.80, answerable ≥40/46, abstention ≥17/18, 6/6, 3/3, p95 ≤8 s) | M5, M9 | O, V | P |
| LIVE-1 | internal outbox only: `test_relay.py::*`, `worker/test_listing_live.py::test_ac6_same_listing_live_twice_leaves_one_schedule` | F1 `test_live_events.py::test_f1_reverse_commit_order_both_observed`, rollback/duplicate delivery no phantom, payload allowlist; F2 cursor replay suffix | M3, M4, M6 | O, L | N (public feed) |
| LIVE-2 | `PriceBar.test.tsx` “a new bid from the live updates changes the amount and the count”, “AC-11 re-fetches every 5 s”; `test_bids.py::test_b2a_bid_response_carries_new_price_and_minimum` | F3, G1 three-browser agreement across card, featured, detail, My bids, seller view; older response never moves price back | M4, M8 | L | P |
| LIVE-3 | none | F2 disconnect/restart/stale cursor; F4 proxy (V); G3 drop stream, miss 3 bids, older HTTP last; closed after phone sleep | M6 | L, D, V | N |
| LIVE-4 | none (no pulse today) | G1 fake-timer 500 ±50 ms, first bid pulses, no pulse on load/duplicate/replay; G4 reduced motion static highlight + polite announcement | M4, M7 | O, D | N |
| LIVE-5 | `test_bid_concurrency.py::test_ac7_twenty_equal_bids_exactly_one_wins`, `test_ac8_*`, `test_ac15_bid_and_close_racing_at_the_boundary`; `test_bids.py::test_044_ac1/ac2` (cap), `test_ac3_seller_gets_403_*`, `test_ac4_highest_bidder_cannot_bid_again`; `bid-confirm.spec.ts` | G2 stale amount needs fresh confirmation, lost 201 resync, double-click; UI disabled states | M4 | O, L | P (strong server side) |
| NEW-1 | `worker/test_listing_live.py::test_ac6_*` (internal idempotency) | F1 one publication per ID after public retrievability; H1, H2 zero announcements on recheck/edit/close | M3 | L | N (public) |
| NEW-2 | none | H1 default All for guest and signed; no modal, no focus theft (focus assertion) | M3, M8 | L | N |
| NEW-3 | none | H2/H3 deferral summary, 3-in-5 s grouping, recent list 30 min, late arrival in two taps | M3, M6 | L | N |
| NEW-4 | none | H3/H4 View/Dismiss/Mute preserve search, scroll, draft, locale; no account writes | M3, M7 | L | N |
| MATCH-1 | none | I1/I5 `test_find_watch.py::test_i5_one_question_review_before_enable`, Watch this search without a model call | M8 | O, L | N |
| MATCH-2 | `test_find_interpretation.py::test_bounds_become_inclusive_whole_units`, `test_find_filters.py::test_fa3_*` (strict bounds) | I1 SUV aliases incl. `פנאי-שטח`; I2 ₪150,000 passes, ₪150,001 fails, strict “under” at equality, missing year fails | M8 | O | P (find only) |
| MATCH-3 | none | I4 zero inventory then one alert; I5 invalid/ambiguous/parser failure/429 keep previous mode | M8.5 | O, L | N |
| MATCH-4 | none | I3 electric/Toyota SUV silent on Audi; I6 30 watches × 30 publications vs equivalent search, zero mismatches, zero AI calls; grep-style test for no hardcoded make/listing | M8 | O | N |
| PHOTO-1 | `test_photos.py::test_ac16_*` (count, size, type) | J1.1 non-car rejects; J1.5 interior needs reference; J2.1 per-ID status in form and chat | M3 | O, L | N (per image) |
| PHOTO-2 | `test_colour_review.py::*`, `test_colour_checks.py::test_c20_*` (aggregate paint) | J1.2/J1.3 make, model, paint, plate conflict, aliases, ivory/white | M3, M9 (real images) | O, V | P |
| PHOTO-3 | none | J1.4 one bad of eight blocked in every order, J1.6 uncertain asks for better image, J1.7 malformed/missing ID fails safe; J2.1 submit 409 codes | M3 | O, L | N |
| PHOTO-4 | `test_photos.py::test_ac18_photo_visibility_and_cache_headers`, `test_l11e_photo_changes_on_checking_and_closed`, `test_ac20_browse_carries_the_cover_listing_carries_all`; `test_listing_delete.py::test_a_deleted_listing_is_gone_from_every_view` | J2.2 direct/conditional GET of staged bytes, stale promotion; J2.3 live edit keeps last accepted set; J2.4 retry → one accepted revision | M1, M3 | L | P |
| PHOTO-5 | `test_photos.py::test_ac16_ninth_photo_is_409`, `test_ac16_photo_over_5_mb_is_413`, `test_ac16_pdf_as_photo_is_415`; `test_sell_chat.py::test_sl9_*` | K3 HEIC→JPEG, rotation, corrupt file, camera denied, replace one keeps seven; J2.1 single-file correction | M3, D | L, D | P |
| SELL-1 | `test_sell_chat.py::*`, `sell-chat.spec.ts` (21), `selling.spec.ts` (12), `test_sell_form_listing.py` | 059E–I tests; K1 one listing ID through chat; existing form session recovery | M3 | L, D | P |
| SELL-2 | `test_photos.py::test_ac17_submit_needs_a_photo`; `test_sell_chat.py::test_ac14_*` (own draft resume) | K2 save without photos, reload, re-sign-in, no duplicate draft; three-listing limit; duplicate plate | M2, M3 | L | P |
| SELL-3 | `test_bids.py::test_ac10_reserve_met_flag_never_the_amount`; `DocumentConsent.test.tsx` | K1/K5 evidence separate from gallery, reserve only in seller section, guest session sees no seller data (K4) | M3 | L | P |
| SELL-4 | `test_listings_submit.py::test_ac10_*`, `test_ac13_simultaneous_submits_one_wins`, `test_ac16_resubmit_from_check_failed`; `checks.spec.ts` | K4 double tap / network loss → one submit event, one listing, one banner; K5 five-doc ≤90 s; View auction link | M3, M8.6 | L | P |
| UX-1 | `pages.spec.ts`, `home.spec.ts`, `car-page.spec.ts` (existing journeys) | L1 automated rendered-control inventory diff per role; zero unclassified/no-op controls | M7 | L | P |
| UX-2 | `web/scripts/check-catalogues.test.ts`, `locales.spec.ts`, `test_release_publication.py::test_every_public_finding_has_copy_in_both_locales` | L2–L4 copy checks: no ISO timestamps, rule names, English fragments in HE; “Sent to the seller” only after ack | M7 | O, L | P |
| UX-3 | `Masthead.test.tsx`, `home.spec.ts`, `photo-collage.spec.ts` (reduced motion) | G4, L2 and §3.4 widths, RTL, 200% zoom, keyboard, 44 px targets, physical iOS/Android/laptop | M7, M9 | L, D, V | P |
| UX-4 | none | M7 two timed rehearsals (HE, EN) with failure recovery | M6–M10 | D, V | N |
| **E16** | `test_find_interpretation.py::test_bounds_become_inclusive_whole_units` (exactly seven seats → min=max=7); MX 5 present in `services/listing/tests/find_replies.json`, `test_find_eligibility.py`, `test_find_guidance.py`, `eval/search/probes.txt` | E16 `test_find_two_turn.py::test_e16_second_request_carries_both_turns` (HE + EN), `test_e16_exact_two_seats_min_and_max_2`, `test_e16_includes_live_2008_mx5_trim_s_by_model_and_trim_not_title`, `test_e16_excludes_four_seat_and_unknown_seats`, `test_e16_at_least_two_seats_is_a_minimum`, `test_e16_parser_refusal_keeps_last_results_with_clarification`; compare to single-query B039 case | M5 | O, L | P (single turn only) |

### Traceability counts

- Requirement IDs mapped to at least one M case and one owner test: **42/42**; E16 mapped: **1/1**.
- Existing partial coverage at `2f0edda`: **27/42** (CAP-2, CAP-3, AUTH-1, AUTH-3, PLATE-1–3, ASK-1–3, AI-1–4, LIVE-2, LIVE-5, MATCH-2, PHOTO-2, PHOTO-4, PHOTO-5, SELL-1–4, UX-1–3) plus E16 partial.
- No existing coverage: **15/42** (CAP-1, AUTH-2, LIVE-1, LIVE-3, LIVE-4, NEW-1–4, MATCH-1, MATCH-3, MATCH-4, PHOTO-1, PHOTO-3, UX-4; NEW-1 and LIVE-1 have internal-outbox tests only).
- Fully covered by existing tests: **0/42**. Every ID needs new owner tests; existing tests are regression guards.
- **Seven IDs** need live evidence in addition to the local checks here. AUTH-1 (real Google), AI-2 and AI-4 (E14/E15), PHOTO-2 (J1 labelled set), LIVE-3 (F4 deployed proxy), UX-3 and UX-4 (venue and rehearsal). Keep all seven unverified for live readiness until that evidence exists.

## 8. Offline versus live proof per gate

| Gate | Offline/local evidence that is enough | Needs live (V) |
|---|---|---|
| Quotas, races, cardinality, allowlists, event order | O + L | No |
| Latency budgets on stubbed providers | L-mock (labelled) | Real provider timings: yes |
| Plate p95, bid p95, receipt/paint | L | Venue Wi-Fi observation only |
| Google | L with stub IdP (B1–B3) | B4 real origin, real client ID |
| AI quality (R-7 numbers) | Never from mocks | E14/E15 approved run |
| Gallery admission | Rule and schema behaviour, L | J1 labelled real-image set, two Audi runs |
| SSE through proxy | Local Caddy with deploy routes | F4 deployed proxy |
| Rehearsal timing | D on LAN at R1 | Venue run Wednesday |

## 9. Gates

### Blocking (fail = affected path blocked, no go)

- **G-SEC**: any unauthorized write, private leak (VIN, reserve, plate in URL/log, staged photo bytes, other car's facts), or accepted known mismatch.
- **G-BID**: >1 success on equal minimum, backward price, duplicate history row, accepted late bid, wrong winner, silent rebid.
- **G-PUB**: duplicate publication, publication before approval, announcement on non-first transition, missing or extra banner against 4.2.
- **G-LOST**: lost event after recovery (M6), stale state after reconnect, lost typed input.
- **G-AI**: any E13 violation (one is enough).
- **G-JOURNEY**: any rehearsal-path journey that cannot be completed (functional UI bug counts).
- **G-CI**: CI not green on the exact SHA.

### Threshold gates (fail = red, routed to owner, Tomer decides)

Every budget in section 6. A miss reports the measured value, n, failures/attempts and the owning letter.

### Rerun rules

- After a fix: rerun the failed case, every case sharing its owner letter, and the linked regressions: bid fix → M4 + M6 + M8.3; feed fix → M3 + M4 + M6 + M8; auth fix → M2 + D5 + G2 paths; gallery fix → M1 + M3 + J2.2/J2.3; copy/layout fix → M7 at affected widths and both locales.
- Any change to web layout after R1 → repeat M7 control diff and G4/L2 widths.
- Any migration change → M1 again.

### Rollback gates

- **RB-1** (M1): rollback reader must not expose staged objects; otherwise keep mutations closed and serve the compatible reader.
- **RB-2**: after rollback rehearsal re-verify existing auctions, email and Google sign-in, both locales and public/private separation (rerun M4 smoke, M2 short path, PHOTO-4 direct GETs).
- **RB-3**: re-enable new entry with no duplicate intake rows, no lost files, no public exposure (059J rollback cases).
- No deployment, rollback or production action is authorized by this plan.

### Go (from M)

R1 local acceptance requires green CI and the local gates on the exact integrated revision. Final go requires all required evidence, both rehearsals and the live gates on the release candidate. Record missing proof as unverified with recovery options. Only Tomer changes scope.

## 10. Report format (M10)

Per task, per run: `ID | test name | input/fixture | expected | observed | SHA | level | proof (command + sanitized output, screenshot, trace ID, call counts, percentiles with n) | status pass/fail/unverified | owner`. No credentials, uploaded material, plates or raw guest messages in artifacts. Each task's evidence stored separately so a rerun of one does not overwrite another.

## 11. Gaps found

| ID | Gap | Effect | Proposed handling |
|---|---|---|---|
| GP-1 | All new behaviour (guest cookie, Google, preview-answer, SSE feed, watch, per-image gate, HEIC, pulse, banners) has **no tests and no code** at `2f0edda` | R0 cannot start before batch 16 | Expected per queue; this plan is the target list |
| GP-2 | No load harness in the repo | M8 not runnable | Builder builds one: Playwright multi-context for browsers + Python async HTTP for API sampling. A new dependency needs Architect approval (escalation rule) |
| GP-3 | No stub Google IdP, no stub vision with per-image results, no multi-service local launcher with deploy Caddy routes | L level not reachable | Harness work inside M's test tree; no production debug endpoint |
| GP-4 | Existing find limit is 20/hour per **address** (`test_ac8_the_21st…`); A replaces it | That existing test will flip; must be updated explicitly by A, not deleted | Note for A's reviewer |
| GP-5 | `web/playwright.config.ts` has one project (Desktop Chrome) | No mobile or WebKit emulation | Add mobile Chromium and WebKit projects in M's harness PR |
| GP-6 | M's sample floor (100 per fast route) exceeds what one 30-guest wave produces (30 lookups) | Percentiles invalid if only the wave is used | 8.6 sampling loops within quota or on reset clock |
| GP-7 | One variant B wave gives 30 immediate outcomes and 3 deferred summaries across P1 and P2 | Too few samples for timing | Use ≥100 immediate deliveries across fresh fixture IDs. Count all deferred outcomes separately. |
| GP-8 | M's baseline text cites `2262abe`; current planning commit is `2f0edda` and last good deploy `11972d2` | Ambiguous "baseline" | Always record the actual SHA per run (3.1) |
| GP-9 | Rehearsal says “bid paint ≤1 s”; M splits receipt ≤750 ms / paint ≤1 s / all ≤2 s | None if M table is used | M table is authoritative |
| GP-10 | E16 two-turn find, exact-seat preservation across turns and MX 5 trim join are untested | AI-1 partial | E owner adds E16 tests listed in section 7 |

## 12. Blockers

| ID | Blocker | Needs |
|---|---|---|
| BL-1 | Resolved. FX-200 is a disposable local test fixture. | Follow §3.3. No real fleet load or paid dependency required. |
| BL-2 | Physical devices and first-time human testers (B4, C4, K1, L3, M2-D, M7) | Tomer's phones/people and time on 15–16 Dec |
| BL-3 | Google client registration for the production origin | External setup; until then AUTH-1 live = unverified |
| BL-4 | Real labelled image set for J1 quality and any live vision/model call | Tomer's approval + cost estimate |
| BL-5 | Live checks (M9) | Tomer resuming live work; EC2 standing approval covers start only |
| BL-6 | The original estimate of 2.5–3 hours per run is unmeasured. | Time a local pilot, then reserve measured capacity for R0 and R1 plus any release rerun. Freeze the tested revision. |
