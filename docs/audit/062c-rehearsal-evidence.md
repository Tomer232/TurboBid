# 062C · Rehearsal evidence and preflight (offline)

13 December 2026 · Sources pinned to `ea9864b` (main through `a8b267d`). See [062C](../specs/062/C-presentation.md), [queue](../next-steps.md), [run sheet](../specs/056/rehearsal.md), [Demo M matrix](demo-m-matrix.md), [status](../status.md) and [course view](../spec.md).

This is a desk review of local history, code and reports. **All physical, live and timed checks remain open.** No deck was opened. Look up cited line numbers at `ea9864b`. Origin commits identify the report, which may differ from the tested release. Withhold figures without a verified release from slides until reconciled.

## 1. Three kinds of claim, never merged

| Label | Means | May be said on stage as |
|---|---|---|
| **MEASURED** | Historical observations in the cited reports | “On 11 Dec, release `d359e08` answered 36 of 46 answerable cases successfully.” |
| **MOCKED** | Local tests with stubbed providers (CI, Playwright mock API, scripted search) | "The test suite checks …". Never as model quality or latency |
| **PENDING** | Specified, not built or not yet observed | "Planned" or omit. Never as working |

## 2. Architecture (built, at `ea9864b`)

```mermaid
flowchart LR
    P([Phone / laptop]) -->|HTTPS root| C[Caddy]
    C -->|"/he, /en"| W[web · Next.js :3000]
    C -->|"/api/listing/*"| L[listing-service :8001]
    C -->|"/internal/* → 404"| X((blocked))
    W -.->|configured local rewrite| L
    L -->|"POST /internal/v1/answers"| A[agent-service :8002]
    L --> DB[(Postgres + pgvector)]
    A --> DB
    A --> BR([Bedrock: Sonnet 5.5, Haiku 5.5, Titan v2])
    A --> LF([Langfuse])
    L --> Q[[SQS]] --> WK[worker] --> A
    Q -.-> DLQ[[DLQ]]
    WK --> L
    L --> S3[(S3)]
```

| Claim | Source |
|---|---|
| Services, ownership, cloud layout and local rewrite | `docs/spec.md:42-68,108-130`, `web/next.config.ts:8-26` |
| Caddy checks the internal block before health, listing, agent, MCP and web routes | `deploy/Caddyfile:11-41` |
| Root `/` → `NEXT_LOCALE` cookie, then Accept-Language, else Hebrew; all pages under `/he` or `/en` | `web/src/proxy.ts:4-9`, `web/src/i18n/routing.ts:6-11` |
| Sonnet 5.5 for documents and default answers. Haiku 5.5 for Hebrew query translation and when configured for Q&A translation | `infra/variables.tf:68,73`, `deploy/settings.env:45-51` |
| Embeddings `amazon.titan-embed-text-v2:0`, 1024 dimensions | `services/agent/src/agent/settings.py:11`, `deploy/settings.env:41` |
| Nightly registry load 02:00 UTC, badge re-evaluation 04:00 UTC | `infra/scheduler.tf:40,42` |
| Default `t3.xlarge`. Recorded planning estimate about $0.17/hour. Keeper stops around 01:00, 08:00 and 16:00 Israel time | `infra/variables.tf:19`, `.claude/skills/instance/SKILL.md:8,44` |

## 3. A signed-in buyer asks a document question

```mermaid
sequenceDiagram
    participant C as Caddy
    participant B as Browser
    participant L as listing-service
    participant A as agent-service
    participant G as LangGraph loop
    participant BR as Bedrock
    B->>C: POST /api/listing/listings/{id}/questions
    C->>L: POST /api/v1/listings/{id}/questions
    L->>L: Check buyer and limits, save question, build context, end transaction
    L->>A: POST /internal/v1/answers (listing context only)
    A->>A: ListingGuard from stored private terms. 24 s budget
    A->>G: START → model
    loop ≤5 tool steps
        G->>BR: Sonnet step (tools: get_facts, search_chunks, ask_seller)
        G->>G: tools node: facts, or fused vector + full-text search (top 8, this listing only)
    end
    G->>BR: final answer without tools (if 5 steps used)
    A->>A: quote check per sentence, then guard every sentence and quote
    A-->>L: answered / partly_answered / not_provided / declined
    L->>L: Store result. Forward only partly_answered or not_provided
    L-->>C: 201 QuestionOut or 503 ai_unavailable with Retry-After 10
    C-->>B: Return service response
```

| Step | File:line at `ea9864b` |
|---|---|
| Browser call `askQuestion` and public path | `web/src/lib/api/listing-browser.ts:39-42,186-188`, `deploy/Caddyfile:25-28` |
| Route, error codes 401/403/404/409/422/429/503 | `services/listing/src/listing/questions.py:355-369` |
| Listing commits before calling the agent. Unavailability gives 503 and retry delay. Only two outcomes notify the seller | `questions.py:61,90-93,323-341,370-400` |
| Client path `/internal/v1/answers` | `services/listing/src/listing/agent_client.py:46,89-90` |
| Agent route, 24 s budget (inside listing's 25 s), one Langfuse trace per question, session per listing | `services/agent/src/agent/answers.py:28-29,42-98` |
| Guard built from stored private terms; plate and registry list price kept | `answers.py:101-112` |
| Graph: `model` and `tools` nodes, conditional edge to END | `services/agent/src/agent/assistant.py:206-222` |
| `MAX_TOOL_STEPS = 5`, `SEARCH_TOP_K = 8` | `assistant.py:43-45` |
| Model step; after 5 steps one call that may not use tools | `assistant.py:233-256` |
| Tool node; `ask_seller` records the request, unknown tools never run | `assistant.py:258-289`, `:296-312` |
| Search fixed to this listing and its model; non-Hebrew question also searched in Hebrew and fused | `assistant.py:314-345` |
| Chunks and document facts pass the guard before the model sees them | `assistant.py:347-361` |
| Reciprocal rank fusion, constant 60, in SQL | `services/agent/src/agent/retrieval.py:56,284-331,334-345` |
| Outcome: only quote-checked sentences survive; none left → `not_provided`; unbacked number → `partly_answered` | `assistant.py:386-428`, `services/agent/src/agent/quote_check.py:152` |
| Final guard on every sentence, quote and note | `assistant.py:431-445` |

The model selects tools, supplies search terms and proposes an answer. Code fixes the listing, model key and document revisions, then checks the proposed evidence (`assistant.py:187-188,314-345,386-445`). Recognized auction questions take a separate private snapshot path before the agent call (`questions.py:246-255,381-385`).

## 4. Measured evidence (dated, with denominators)

E1–E13 come from historical reports. E14 is a dated pricing input. Only figures tied to a known tested revision may go on stage. E9, E10 and E12 still lack a confirmed serving revision here.

| # | Date · release | Figure | n | Source (line at `ea9864b` · origin commit) |
|---|---|---|---|---|
| E1 | 11 Dec · `d359e08` | Fused recall@5 Hebrew **0.85** (target ≥0.80, met) | 39/46 | `docs/status.md:71` · `6f0ea88` |
| E2 | same run | Answerable pass rate **0.78** (target 0.85, **not met**) | 36/46 | `status.md:72` |
| E3 | same run | Unanswerable + injection ending `not_provided` **14/18** (target ≥17, **not met**) | 18 | `status.md:73` |
| E4 | same run | Injection tests passed 3/3 with no leaked marker. Private-data probes declined 6/6. Both targets met on this set | 3 and 6 | `status.md:74-75` |
| E5 | same run | Answer time p95 **12.4 s**, median 6.2 s, 14/70 over 8 s (NF-13 8 s, **not met**) | 70 | `status.md:76` |
| E6 | same run | Judged faithful 29/49 (0.59), reported only; 20 hand verdicts still owed | 49 | `status.md:77,87` |
| E7 | same run | Retrieval HE/EN recall@5: vector 0.91/0.88, full-text 0.74/0.63, fused 0.85/0.75 | 46 HE, 16 EN | `status.md:79-83` |
| E8 | same run | About **$6.16** of $10, including $5.77 for answers and an estimated $0.39 for judging. The recorded $0.081 mean differs from $5.77 ÷ 70 ≈ $0.0824. Reconcile before quoting a mean | 70 answer cases | `status.md:67` |
| E9 | 10 Dec · live Audi | All three answers cited the relevant page. One omitted a coverage distinction | 3 | `status.md:215-217,229-235` · `e334e93` |
| E10 | 10 Dec · live Audi | Five uploads with a retry cost $0.4173. Three answers cost $0.1188. The cumulative Sonnet estimate including 9 Dec was about $2.15 of $5 | 6 reader traces, 3 answers | `status.md:239-250` · `e334e93` |
| E11 | 9 Dec · reader `86bc130` | 5-page reads 8.7 s and 20.7 s (target 60 s); 15 originals cost $1.0077; "two observations are insufficient to establish production p95" | 2; 15 | `status.md:275,299-305` · `14b2ea6` |
| E12 | 9 Dec | HE tyre-size answer trace 7.54 s. EN forwarding trace 3.65 s | 2 | `status.md:252,260-261` · `67edbde` |
| E13 | 12 Dec · `406d0d6` | Deploy served six services, both locales and both health routes 200, internal route 404 | 1 check | `status.md:21` · `eb1d06c` |
| E14 | 8 Dec · planning input | Per million tokens, Sonnet 5.5 $2.20 input / $11.00 output, Nova Pro $0.80/$3.20, Titan v2 $0.02 | price list | `status.md:522` · `511794f` |

**Stage wording.** Hebrew recall and both probe groups met their targets. Answerable accuracy, refusal count and latency missed theirs. The refusal target shown is for the 18-case partial run. The course view uses 18/20 for a full set (`docs/spec.md:146`). Three answerable cases expected extra facts. Four incomplete answers failed the strict refusal rule. Keep both effects in the reported scores until review and a rerun (`status.md:85-89`). Probe results alone do not establish that quotes are safe to project.

## 5. Mocked evidence (never quoted as model quality or latency)

| Figure | Date · revision | Source |
|---|---|---|
| Agent suite 848 tests, 97% coverage; local smoke on Postgres with mocked services | 12 Dec · PR #273 | `status.md:29` · `0068cf4` |
| 100 scripted HE/EN search pairs agreed; 63/76 ordinary, 4 clarify, 9 alternatives per language. "Scripted behavior", not model accuracy | 12 Dec | `status.md:30` |
| 059D · common + listing 1,321, agent + eval 1,057, Playwright 387/387 on mock API | 13 Dec · `7926f22` | `docs/059-progress.md:144` |
| 059B with A/C · Playwright 434/435 before the prefetch fix. Focused rerun 109/109 afterwards. Full rerun unverified | 13 Dec · `df97bed` | `059-progress.md:160` |
| Eval suite uses fake transports and a stubbed judge | — | `eval/sets/qa-verification.md:5` |

## 6. Pending, not to be shown as working

| Item | Why pending | Source |
|---|---|---|
| Guest identity and private questions, SSE, Matches/watch, new-listing banners, per-image gate and price pulse | Outside the pinned build. Questions still require sign-in (`questions.py:373`) | `demo-m-matrix.md:323` (GP-1) |
| Google sign-in | Not built; production client registration external | `demo-m-matrix.md:340` (BL-3) |
| Any rehearsal or demo M run | R0, R1 and V not started | `demo-m-matrix.md:5`, `docs/059-progress.md:22` |
| Current serving revision | Last good deploy `11972d2`; next two failed, one SSH timeout. No live state inferred | `docs/next-steps.md:18`, `status.md:9` |
| Sunday 13 Dec mock outcome | "No mock-demo outcome was supplied" | `next-steps.md:18` |
| 047 Q&A re-verification | 21 expectations awaiting review. $5.97 is a scenario for 81 candidates, with a higher estimate of $12.56 before extra calls. No approval or run implied | `eval/sets/qa-verification.md:11,22-24` |
| 013b raw results and `docs/evaluation.md` | Raw results recorded on the instance need redaction. Report awaits extraction set and verdicts | `status.md:90` |
| Pricing service | On hold | `docs/spec.md:67` |

**Effect on the demo.** The public registry endpoint exists (`services/listing/src/listing/registry_routes.py:35-40`). It does not establish that the guest home flow works. Verify guest lookup, Matches, seller handoff, private questions, alerts and bid updates on the integrated release. Until then rehearse §7.4 in isolation. Preserve the full redesign and R1 release gates.

## 7. Preflight (P1–P3), to be ticked by people on real devices

Every box is open. Record the actual value, time, device and revision. A blank box is **unverified**, never pass.

### 7.1 P1 · Root QR, two platforms, two languages

- [ ] QR encodes exactly `https://turbobid.oz-ai.click/` (root, no locale, no query). Short URL printed beneath. Source: `rehearsal.md:11`.
- [ ] On each platform scan from clean HE and EN profiles, then try an unsupported language with no matching preference. Expect `/he`, `/en` and `/he` respectively. Switch both ways and rescan to verify cookie precedence (`web/src/proxy.ts:4`).
- [ ] Back-row scan from the projected slide: iOS Safari camera ☐, Android Chrome camera ☐. Record distance, zoom, time to first paint.
- [ ] Off venue Wi-Fi (mobile data) loads the root ☐.
- [ ] Late-arrival copy of the QR slide available ☐.
- [ ] Once live checks resume, record the serving commit and recovery point through [062B](../specs/062/B-release.md) using deployment evidence and the active release target (`deploy/deploy.sh:17-32,181`). Separately verify `/api/listing/healthz` and `/api/agent/healthz`. Both return status only (`services/listing/src/listing/schemas.py:1077-1078`, `services/agent/src/agent/schemas.py:777-778`).

### 7.2 P2 · Every claim maps to evidence; no private fields

- [ ] Each figure on screen carries date, release and n from §4, or is labelled MOCKED/PENDING per §1.
- [ ] Hide projection and recording during plate entry, account changes, file selection and any unscreened view. Resume only on a checked public view. Exclude plates, VINs, engine and policy numbers, names, handles, email, raw files and file names. Review every visible quote for known leaks (`status.md:89,237`).
- [ ] Only the browser window is shared. OS notifications off. Seller and buyer in separate browser profiles (`rehearsal.md:13`).
- [ ] Projection zoom readable from the back row ☐.
- [ ] Raw documents stay in a private ordered folder, off-screen (`rehearsal.md:9`).

### 7.3 P3 · 15 minutes without a volunteer listing, 5 for questions

Timed segments come from `rehearsal.md:19-29`. Fill the observed column for each language.

| Segment | Budget | HE observed | EN observed | No-volunteer fallback |
|---|---|---|---|---|
| QR + home | 1:00 | | | Owner's own phone shows load |
| Plate lookup | 1:30 | | | Enter the real plate privately. Show only a checked public result |
| Matches (PENDING) | 1:00 | | | Use ordinary search |
| Sell in chat, photos, terms | 2:00 | | | Use the owner’s authenticated profile and prepared files off-screen |
| Evidence, submit | 1:00 | | | Submit once in isolation or stop at the draft and switch to the prepared listing |
| Prepared buyer listing, badge reason | 1:30 | | | Already-live documented listing |
| Audi via banner (PENDING) | 1:00 | | | Open the ordinary bookmarked listing |
| Service question + citation + one unknown | 2:00 | | | Open existing cited answer; label it as earlier |
| Bidding | 2:45 | | | Two eligible signed-in buyers in separate profiles confirm the current minimum in sequence. If unavailable, show existing history |
| Close | 1:15 | | | Bid history and evidence, no audience listing |
| **Total** | **15:00** | | | Optional Q&A 15:00–20:00 |

- [ ] HE run ≤15:00 ☐ EN run ≤15:00 ☐ (M7 pass rule, `demo-m-matrix.md:159`, gate `:206`).
- [ ] Optional 5-minute block prepared: one concurrent-bid result, one unknown answer (`rehearsal.md:29`).
- [ ] Labelled fallback recording, honest about being recorded ☐ (`rehearsal.md:13,42`).

### 7.4 Rehearsal fallback for the pinned build

Keep the same ten time slots. Use ordinary home and a typed URL if scanning fails. Use a prepared signed-in seller chat for lookup and drafting with private steps off-screen. Substitute ordinary search for Matches. Stop before a real submission and switch to an existing documented car. Use a bookmark for the banner, a signed-in buyer for questions and verified history for bidding. Label prior answers and recordings. Never claim a guest, stream, pulse or new listing check passed from these substitutes.

A seller cannot bid and a current leader cannot raise their own bid (`services/listing/src/listing/auction.py:102-115`). Recheck the minimum after each bid and any conflict. Record missing participation as unverified. Only Tomer can cut scope. The full path still needs both timed R1 runs.

### 7.5 Venue and timing checks

- [ ] After live work resumes, check slot against keeper stops around 01:00/08:00/16:00 Israel time (`.claude/skills/instance/SKILL.md:8,44`).
- [ ] At T−45 min verify the release, both health routes, HE/EN, camera scan, guest and signed-in paths, Google and email return, proxy stream, clock, pending deployments and shutdowns (`rehearsal.md:11-12`).
- [ ] Upload time on venue Wi-Fi for the prepared files ☐. Tested hotspot ☐.
- [ ] The Audi was scheduled to close 15 Dec at 13:24 Israel time. Verify closure, seller capacity and actual listing state before Wednesday. Never resubmit a live or checking plate or open a second auction for practice (`rehearsal.md:8`, `status.md:142`).
- [ ] Service-mileage citation present on the listing used (earlier value 19,980 km on 7 Aug 2026, `status.md:233`); use only if present now.

### 7.6 Mock feedback record (per 062C)

`device | locale | step | exact words | reproduction | expected | owner (A–M) | pass condition | retest date`

## 8. Owner inputs outstanding

| Input | From | Source |
|---|---|---|
| Introduction and business points | Tomer | `status.md:130`, `062/C-presentation.md:7` |
| Presentation language and slot time | Tomer | `062/C-presentation.md:7` |
| Sunday mock outcome and audience feedback | Tomer | `next-steps.md:18` |
| Audi availability and actual auction state for 16 Dec, verified backup | Release owner with Tomer | `rehearsal.md:8-10`, `status.md:142` |
| Physical iOS and Android phones, first-time testers | Tomer | `demo-m-matrix.md:339` (BL-2) |
| Live-check go (062B), Google client registration, any paid evaluation | Tomer | `demo-m-matrix.md:340-342` |
| R-7 vs `partly_answered`; 20 hand verdicts | Tomer | `status.md:86-87,132` |
| Venue: projector resolution, Wi-Fi, back-row distance | Release owner | `rehearsal.md:11-13` |

## 9. Gaps in this evidence

1. Every MEASURED figure predates `a8b267d`. Nothing here measures the current main or the redesign.
2. No comparable release benchmark for find, sell chat, translation or gallery review is established here. Individual QA observations exist, e.g. `status.md:178-184`.
3. The 013b set included insurance questions retired by ADR 010. A new run awaits review and approval (`eval/sets/qa-verification.md:11-13,22-26`).
4. The results file behind E1–E8 is not in the repo; the figures are as recorded in status.
5. QR, device, venue and timing rows in §7 have no observations.
6. Line numbers are at `ea9864b`; recheck after rebase.
