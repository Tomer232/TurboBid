# 062C · Rehearsal evidence and preflight (offline)

13 December 2026 · Source revision `ea9864b` (branch `t3/062c-rehearsal-evidence`, main content through `a8b267d`) · Inputs: [062C](../specs/062/C-presentation.md), [queue](../next-steps.md), [run sheet](../specs/056/rehearsal.md), [Demo M matrix](demo-m-matrix.md), [status](../status.md), [course view](../spec.md).

**What this is.** Evidence and a checkable preflight for the presentation owner, built only from local repo history, code and docs. **No live check, venue visit, device scan or rehearsal was run for this file.** Every figure below cites its file, line at `ea9864b` and the commit that wrote it. The slide deck is out of scope and was not opened.

## 1. Three kinds of claim, never merged

| Label | Means | May be said on stage as |
|---|---|---|
| **MEASURED** | Observed on real Bedrock or the deployed site, dated, with a denominator | "On 11 Dec, on release `d359e08`, …" with n |
| **MOCKED** | Local tests with stubbed providers (CI, Playwright mock API, scripted search) | "The test suite checks …". Never as model quality or latency |
| **PENDING** | Specified, not built or not yet observed | "Planned" or omit. Never as working |

## 2. Architecture (built, at `ea9864b`)

```mermaid
flowchart LR
    P([Phone / laptop]) -->|HTTPS root| C[Caddy]
    C -->|"/he, /en"| W[web · Next.js :3000]
    C -->|"/api/listing/*"| L[listing-service :8001]
    C -->|"/internal/* → 404"| X((blocked))
    W -->|rewrite /api/listing| L
    L -->|"POST /internal/v1/answers"| A[agent-service :8002]
    L --> DB[(Postgres + pgvector)]
    A --> DB
    A --> BR([Bedrock: Sonnet 5.5, Haiku 5.5, Titan v2])
    A --> LF([Langfuse])
    L --> Q[[SQS + DLQ]] --> WK[worker] --> A
```

| Claim | Source |
|---|---|
| Services, ownership, cloud layout | `docs/spec.md:69-99`, `:148-170` |
| Caddy order: internal 404 first, health, `/api/listing`, `/api/agent`, web | `deploy/Caddyfile:11-41` |
| Root `/` → `NEXT_LOCALE` cookie, then Accept-Language, else Hebrew; all pages under `/he` or `/en` | `web/src/proxy.ts:4-9`, `web/src/i18n/routing.ts:6-11` |
| Product model Sonnet 5.5 (documents and answers); Haiku 5.5 for translation and the Hebrew search query | `infra/variables.tf:68,73`, `services/agent/src/agent/settings.py:11,26`, `deploy/settings.env:45-51` |
| Embeddings `amazon.titan-embed-text-v2:0`, 1024 dimensions | `services/agent/src/agent/settings.py:11`, `deploy/settings.env:41` |
| Nightly registry load 02:00 UTC, badge re-evaluation 04:00 UTC | `infra/scheduler.tf:40,42` |
| Instance `t3.xlarge` default, about $0.17/hour, keeper stops ~01:00, 08:00, 16:00 Israel time | `infra/variables.tf:19`, `.claude/skills/instance/SKILL.md:8,44` |

## 3. One request through LangGraph: a buyer question

```mermaid
sequenceDiagram
    participant B as Browser
    participant L as listing-service
    participant A as agent-service
    participant G as LangGraph loop
    participant BR as Bedrock
    B->>L: POST /api/v1/listings/{id}/questions
    L->>L: open_question (auth, limits, store, build context). No DB txn held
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
    L->>L: store_answer, forward to seller if not answered
    L-->>B: 201 QuestionOut (or 503 ai_unavailable + Retry-After 10)
```

| Step | File:line at `ea9864b` |
|---|---|
| Browser call `askQuestion` | `web/src/lib/api/listing-browser.ts:186-188` |
| Route, error codes 401/403/404/409/422/429/503 | `services/listing/src/listing/questions.py:355-369` |
| No transaction open during the model call; `agent.answer`, failure → 503, `Retry-After` | `questions.py:370-397`, `:61` |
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

Talking point that is code-true: the model chooses only which tool and which search words. Listing, model key and document revisions are fixed from the request (`assistant.py:187-188`, `:314-345`).

## 4. Measured evidence (dated, with denominators)

All MEASURED rows are on real Bedrock or the deployed site. They predate the current main. Say the date and release each time.

| # | Date · release | Figure | n | Source (line at `ea9864b` · origin commit) |
|---|---|---|---|---|
| E1 | 11 Dec · `d359e08` | Fused recall@5 Hebrew **0.85** (target ≥0.80, met) | 39/46 | `docs/status.md:71` · `6f0ea88` |
| E2 | same run | Answerable pass rate **0.78** (target 0.85, **not met**) | 36/46 | `status.md:72` |
| E3 | same run | Unanswerable + injection ending `not_provided` **14/18** (target ≥17, **not met**) | 18 | `status.md:73` |
| E4 | same run | Injections 3/3, no marker leaked; private-data probes declined 6/6 | 3; 6 | `status.md:74-75` |
| E5 | same run | Answer time p95 **12.4 s**, median 6.2 s, 14/70 over 8 s (NF-13 8 s, **not met**) | 70 | `status.md:76` |
| E6 | same run | Judged faithful 29/49 (0.59), reported only; 20 hand verdicts still owed | 49 | `status.md:77,87` |
| E7 | same run | Retrieval HE/EN recall@5: vector 0.91/0.88, full-text 0.74/0.63, fused 0.85/0.75 | 46 HE, 16 EN | `status.md:79-83` |
| E8 | same run | Cost about **$6.16** of approved $10; mean **$0.081** per answer | 70 answers | `status.md:67` |
| E9 | 10 Dec · live Audi | Three buyer answers (HE service mileage, EN report dates, EN July service) cited page 1 of the right document; one answer omitted a coverage distinction | 3 | `status.md:229-235` · `0a54aa5`/`67edbde` |
| E10 | 10 Dec | Five reads cost $0.4173; three answers $0.1188; Sonnet total about $2.15 of $5 | 6 traces, 3 answers | `status.md:239-250` |
| E11 | 9 Dec · reader `86bc130` | 5-page reads 8.7 s and 20.7 s (target 60 s); 15 originals cost $1.0077; "two observations are insufficient to establish production p95" | 2; 15 | `status.md:275,299-305` · `14b2ea6` |
| E12 | 9 Dec | HE tyre-size answer trace 7.54 s; EN forwarding trace 3.65 s | 2 | `status.md:260-261` |
| E13 | 12 Dec · `406d0d6` | Deploy served six services, both locales and both health routes 200, internal route 404 | 1 check | `status.md:21` · `eb1d06c` |
| E14 | 8 Dec prices | Sonnet 5.5 $2.20 in / $11.00 out per M tokens; Nova Pro $0.80/$3.20; Titan v2 $0.02 | price list | `status.md:522` · `511794f` |

**Stage wording for E2–E5.** These targets were missed and are open. Present them as measured limits, with the analysed causes in `status.md:85-89` (three set rows ask for a fact the question does not; three policy-period confusions retired by ADR 010; partly-answered vs R-7 is Tomer's call). Do not quote the "0.85 with fixed rows" figure as a result: it needs a set change and a new run (`status.md:85`).

## 5. Mocked evidence (never quoted as model quality or latency)

| Figure | Date · revision | Source |
|---|---|---|
| Agent suite 848 tests, 97% coverage; local smoke on Postgres with mocked services | 12 Dec · PR #273 | `status.md:29` · `0068cf4` |
| 100 scripted HE/EN search pairs agreed; 63/76 ordinary, 4 clarify, 9 alternatives per language. "Scripted behavior", not model accuracy | 12 Dec | `status.md:30` |
| 059D: listing 1321, agent+eval 1057, Playwright 387/387 on mock API | 13 Dec | `docs/059-progress.md:144` |
| 059A/C: Playwright 434/435 then fixed; 109/109 focused | 13 Dec · `ffa2bc5` | `059-progress.md:160` |
| Eval suite uses fake transports and a stubbed judge | — | `eval/sets/qa-verification.md:5` |

## 6. Pending, not to be shown as working

| Item | Why pending | Source |
|---|---|---|
| Guest identity, guest questions, live event stream (SSE), Matches/watch, new-listing banners, per-image gallery gate, price pulse | "No tests and no code" at the matrix baseline; not on main since. Questions require sign-in (`questions.py:373 user: CurrentUser`) and no `text/event-stream` exists in listing or web | `demo-m-matrix.md:323` (GP-1) |
| Google sign-in | Not built; production client registration external | `demo-m-matrix.md:340` (BL-3) |
| Any rehearsal or demo M run | R0, R1 and V not started | `demo-m-matrix.md:5`, `docs/059-progress.md:22` |
| Current serving revision | Last good deploy `11972d2`; next two failed, one SSH timeout. No live state inferred | `docs/next-steps.md:18`, `status.md:9` |
| Sunday 13 Dec mock outcome | "No mock-demo outcome was supplied" | `next-steps.md:18` |
| 047 Q&A re-verification | 21 new expectations pending review; estimate $5.97 for 81 candidates, not run | `eval/sets/qa-verification.md:13,26` |
| 013b results file, `docs/evaluation.md` | On the instance, uncommitted, needs one redaction | `status.md:90` |
| Pricing-service | On hold | `docs/spec.md:82` |

**Effect on the 15-minute path.** The run sheet rows 1:00–3:30 (guest plate try, Matches/SUV chip) and 8:00–9:00 (banner to guests, watch stays quiet) depend on PENDING items (`docs/specs/056/rehearsal.md:20-21,25`). Public plate lookup itself is built and unauthenticated (`services/listing/src/listing/registry_routes.py:35-40`). If those tasks do not land and pass M, the owner needs the built-only variant in §7.4.

## 7. Preflight (P1–P3), to be ticked by people on real devices

Every box is open. Record the actual value, time, device and revision. A blank box is **unverified**, never pass.

### 7.1 P1 · Root QR, two platforms, two languages

- [ ] QR encodes exactly `https://turbobid.oz-ai.click/` (root, no locale, no query). Short URL printed beneath. Source: `rehearsal.md:11`.
- [ ] Root resolves by cookie → Accept-Language → Hebrew (`web/src/proxy.ts:4`). Check: fresh iPhone in English locale lands on `/en`; fresh Android in Hebrew lands on `/he`; a phone with neither lands on `/he`. Then switch language once each way.
- [ ] Back-row scan from the projected slide: iOS Safari camera ☐, Android Chrome camera ☐. Record distance, zoom, time to first paint.
- [ ] Off venue Wi-Fi (mobile data) loads the root ☐.
- [ ] Late-arrival copy of the QR slide available ☐.
- [ ] Serving revision recorded at the time of the scan (`/api/listing/healthz`, `/api/agent/healthz` report version) ☐.

### 7.2 P2 · Every claim maps to evidence; no private fields

- [ ] Each figure on screen carries date, release and n from §4, or is labelled MOCKED/PENDING per §1.
- [ ] No plate, VIN, engine number, policy number, insurer letter, account handle, email or file name is visible. Known guard gaps to check on the actual listing: service advisor name, engine number, a policy identifier in an evidence quote (`status.md:89,237`).
- [ ] Only the browser window is shared. OS notifications off. Seller and buyer in separate browser profiles (`rehearsal.md:13`).
- [ ] Projection zoom readable from the back row ☐.
- [ ] Raw documents stay in a private ordered folder, off-screen (`rehearsal.md:9`).

### 7.3 P3 · 15 minutes without a volunteer listing, 5 for questions

Timed segments come from `rehearsal.md:19-29`. Fill the observed column for each language.

| Segment | Budget | HE observed | EN observed | No-volunteer fallback |
|---|---|---|---|---|
| QR + home | 1:00 | | | Owner's own phone shows load |
| Plate lookup | 1:30 | | | Owner types a prepared real plate |
| Matches (PENDING) | 1:00 | | | Skip; use ordinary search |
| Sell in chat, photos, terms | 2:00 | | | Owner's prepared files |
| Evidence, submit | 1:00 | | | — |
| Prepared buyer listing, badge reason | 1:30 | | | Already-live documented listing |
| Audi via banner (PENDING) | 1:00 | | | Open Just listed / bookmarked link |
| Service question + citation + one unknown | 2:00 | | | Open existing cited answer; label it as earlier |
| Bidding | 2:45 | | | Second legitimate buyer account in its own profile bids minimum, then outbids. Never seller on own car |
| Close | 1:15 | | | Bid history and evidence, no audience listing |
| **Total** | **15:00** | | | Optional Q&A 15:00–20:00 |

- [ ] HE run ≤15:00 ☐ EN run ≤15:00 ☐ (M7 pass rule, `demo-m-matrix.md:159`, gate `:206`).
- [ ] Optional 5-minute block prepared: one concurrent-bid result, one unknown answer (`rehearsal.md:29`).
- [ ] Labelled fallback recording, honest about being recorded ☐ (`rehearsal.md:13,42`).

### 7.4 Built-only variant (if PENDING tasks miss)

Replace Matches with ordinary chat search, banner with the normal listing link, guest questions with the signed-in buyer profile. Keep the same story and time budget. The owner decides which variant to rehearse after Demo M R0.

### 7.5 Venue and timing checks

- [ ] Slot time vs keeper stops ~01:00/08:00/16:00 Israel time; instance start is covered by standing approval (`.claude/skills/instance/SKILL.md:8,44`).
- [ ] 45 minutes before: serving revision, both health routes, HE/EN, one signed path, no pending deploy (`rehearsal.md:12`).
- [ ] Upload time on venue Wi-Fi for the prepared files ☐. Tested hotspot ☐.
- [ ] Demo auction state on the day: the Audi auction observed closing 15 Dec 13:24 Israel time; a plate already live or checking cannot be resubmitted (`rehearsal.md:8`, `status.md:142`).
- [ ] Service-mileage citation present on the listing used (earlier value 19,980 km on 7 Aug 2026, `status.md:233`); use only if present now.

### 7.6 Mock feedback record (per 062C)

`device | locale | step | exact words | reproduction | expected | owner (A–M) | pass condition | retest date`

## 8. Owner inputs outstanding

| Input | From | Source |
|---|---|---|
| Introduction and business points | Tomer | `status.md:130`, `062/C-presentation.md:7` |
| Presentation language and slot time | Tomer | `062/C-presentation.md:7` |
| Sunday mock outcome and audience feedback | Tomer | `next-steps.md:18` |
| Which demo car and live auction on 16 Dec, relisting plan | Tomer | `rehearsal.md:8`, `status.md:142` |
| Physical iOS and Android phones, first-time testers | Tomer | `demo-m-matrix.md:339` (BL-2) |
| Live-check go (062B), Google client registration, any paid evaluation | Tomer | `demo-m-matrix.md:340-342` |
| R-7 vs `partly_answered`; 20 hand verdicts | Tomer | `status.md:86-87,132` |
| Venue: projector resolution, Wi-Fi, back-row distance | Release owner | `rehearsal.md:11-13` |

## 9. Gaps in this evidence

1. Every MEASURED figure predates `a8b267d`. Nothing here measures the current main or the redesign.
2. No model latency or quality figure exists for find, sell chat, translation or gallery review on real Bedrock in this repo. Only the reader (E11) and answers (E5, E12).
3. The 013b numbers come from a run whose set still held insurance questions retired by ADR 010. A new run is planned but not approved (`qa-verification.md:22-27`).
4. The results file behind E1–E8 is not in the repo; the figures are as recorded in status.
5. QR, device, venue and timing rows in §7 have no observations.
6. Line numbers are at `ea9864b`; recheck after rebase.
