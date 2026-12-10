# Audit: what we promised against what we built, 10 Dec 2026

Asked by Tomer on 10 Dec: "need to look at what we promised there and verify we have it, and where we are behind". Read against `main` at `29f3951` (PR #202, spec 038) and the course task at `9c2c6ec`. The code was read, not run. Live results come from `docs/status.md`.

**Status words.** *Verified*: a test in CI asserts it, or a live check in `docs/status.md` saw it (marked **live**). *Unverified*: code present, no test or live check found. *Partly*: some of the requirement is missing. *Not built*. *On hold*: Tomer paused it (price range, section 10).

**Path legend.** `L/` = `services/listing/src/listing/`, `LT/` = `services/listing/tests/`, `A/` = `services/agent/src/agent/`, `AT/` = `services/agent/tests/`, `WK/` = `services/worker/`, `W/` = `web/`.

## 1. Headline

```mermaid
flowchart LR
    subgraph OK[Built and verified]
        R[Registry G]:::ok
        L[Listings L]:::ok
        D[Documents D]:::ok
        C[Badges C]:::ok
        Q[Q&A and find Q]:::ok
        B[Auction B]:::ok
        M[MCP M]:::ok
        I[Languages I]:::ok
    end
    subgraph GAP[Behind]
        E[Evaluation R-3, R-6 to R-9<br/>harness only, never run]:::bad
        N7[In-app notifications N-7, W-8<br/>API only, no page]:::warn
        RD[README NF-38]:::warn
        P[Price range P, B-8, NF-4]:::hold
    end
    classDef ok fill:#d4edda,stroke:#2e7d32
    classDef bad fill:#f8d7da,stroke:#c62828
    classDef warn fill:#fff3cd,stroke:#f9a825
    classDef hold fill:#e0e0e0,stroke:#757575
```

- Almost every must and should ID outside the paused price range is verified by a test, and the core flows also by a live check. The exceptions are not built (R-6, R-10, W-8, NF-16, NF-38), partly built (L-7, D-9, D-11, D-13, R-3, R-7 to R-9, N-7, NF-12 to NF-15, NF-20, NF-37) or unverified (D-8, W-9, I-12).
- The one must-level gap is still the evaluation run, 013b (R-3, R-6 to R-9). The harness exists (`eval/src/eval/`), but no labelled set, results table or hand verdicts are committed. `docs/spec.md` section 8 promises its numbers.
- The course minimum is met in full (section 4).
- `docs/spec.md` had drifted from the build in eight places. This PR fixes them (section 5).

## 2. `docs/spec.md`, section by section

| Section | Claim | Status | Evidence |
|---|---|---|---|
| 1, 2 | Two badges from registry and documents, sorted by them; Q&A, find and sell in chat; timed auction with hidden reserve | Verified, **live** | status.md "Live cutover, 9 Dec": all 11 live listings carry both badges. Find, ask, bid and My bids were walked in the browser on 9 Dec at 13:10 |
| 3 | Seven-step user flow | Steps 1 to 7 verified by tests. Step 1 and 2 through the chat, with a new plate, **not walked live** (024 AC-24) | `LT/test_listings_create.py`, `LT/test_sell_chat.py`, `W/e2e/sell-chat.spec.ts` |
| 3 | Badge table, notices, trust rank, no-mileage rule | Verified | `LT/test_badge_rules.py` (037b), `L/trust_rank.py:25` |
| 4 | listing, agent and worker services, MCP | Verified, **live** | MCP handshake and tool list on `turbobid.oz-ai.click/mcp`, 9 Dec |
| 4 | pricing-service | On hold, not built | No `services/pricing*`. Marked "on hold" in the diagram by this PR |
| 5 | FR table (accounts, plate lookup, extraction, badges, Q&A, auction) | Verified | Sections 3.1 to 3.8 below |
| 5 | NFR errors, failure, registry copy, duplicates, languages | Verified | NF rows below |
| 5 | NFR latency p95 | Partly | Single live timings only: lookup 12 to 26 ms warm, answers 2.7 to 7.5 s, five-page reads 8.7 and 20.7 s. No p95 run. One seven-page policy took 73.7 s, and the worker's 90 s timeout fired on 10 Dec |
| 5 | NFR cost | Verified | NF-17, NF-18, NF-20 below. Embedding cost is still unpriced in Langfuse |
| 6 | Data model | Verified | Migrations through listing `0024` and agent `0003` |
| 7 | Cloud: one EC2, SQS + DLQ, SNS, EventBridge, S3 dump, Bedrock by instance role | Verified, **live** | Spec 011 AC-10, AC-11 and AC-13 on 8 Dec (status.md) |
| 8 | Five AI jobs | Jobs 1 to 4 verified, **live**. Job 5, the judge, is wired and called once per model, but has never run on the sets | status.md 8 to 10 Dec |
| 8 | RAG evaluation numbers | **Not built** | No sets or results committed (R-6 to R-9) |
| 9 | Test plan | Verified | `.github/workflows/ci.yml`: eight required jobs |

## 3. Every must and should requirement

### 3.1 Users (U)

| ID | Status | Evidence |
|---|---|---|
| U-1 | Verified | `LT/test_users.py:1`, `W/e2e/pages.spec.ts:47` |
| U-2 | Verified | `L/auth.py:69`, `LT/test_bids.py:119` |
| U-3 | Verified | `LT/test_users.py:1` |
| U-4 | Verified | `L/documents.py:199`, `LT/test_documents.py:161`; `403 not_owner` live on 9 Dec (033) |
| U-5 | Verified | `L/auction.py:98`, `LT/test_bids.py:119` |
| U-6 | Verified | `LT/test_browse.py:131` |
| U-7 | Verified | `LT/test_users.py:1`, `LT/test_http_conventions.py:254` |

### 3.2 Registry (G)

| ID | Status | Evidence |
|---|---|---|
| G-1, G-2 | Verified, **live** | `LT/test_registry_load.py:70`; 14 datasets loaded on 7 Dec (status.md) |
| G-3 | Verified | `LT/test_registry_load.py:200` |
| G-4 | Verified | `LT/test_registry_load.py:582` |
| G-5 | Verified | `LT/test_registry_card.py:251` |
| G-6 | Verified | `LT/test_registry_load.py:277` |
| G-7 | Verified | `L/registry_sources.py:138`, `LT/test_mileage_evidence.py:29` |
| G-8, G-9 | Verified, **live** | `LT/test_registry.py:60`; three demo plates resolved on 7 Dec |
| G-10 | Verified | `LT/test_registry_card.py:234` |
| G-11 | Verified | `LT/test_registry_load.py:367` |
| G-12 | Verified, **live** | `LT/test_registry_load.py:101`; 13,949 garages loaded |
| G-13 (S) | Verified | `AT/test_model_stats.py:1` |
| G-14 | Verified, **live** | `services/listing/scripts/check_registry_access.py`; access check on 7 Dec |

### 3.3 Listings (L)

| ID | Status | Evidence |
|---|---|---|
| L-1, L-2, L-3 | Verified | `LT/test_listings_create.py:20`, `:65`; `L/listings.py:286` |
| L-4 | Verified | `L/listings.py:89-99`, `LT/test_transitions.py:22` |
| L-5, L-6 | Verified | `LT/test_listings_submit.py:1` |
| L-7 | Partly | Retry from `check_failed` is tested (`LT/test_listings_submit.py:225`). No test shows the seller which check failed and why |
| L-8 | Verified | `LT/test_listings_create.py:153` |
| L-9 | Verified | `LT/test_browse.py:43` |
| L-10 (S) | Verified | `LT/test_browse.py:1` |
| L-11 | Verified | `L/photos.py:28`, `L/listings.py:605`, `LT/test_photos.py:1` |
| L-13 | Verified | Partial unique index in `migrations/versions/0001_*.py:107`, `LT/test_listings_submit.py:144` |
| L-14 | Verified | `LT/test_registry_card.py:99` |
| L-15, L-17 | Verified | `L/listing_text.py:1`, `AT/test_listing_text.py:1` |
| L-16 | Verified | `L/listings.py:315`, `W/src/components/sell/ListingForm.test.tsx:56` |
| L-18 | Verified | `L/seller_rules.py:40-58`, `LT/test_seller_rules.py:53`. Default 3; `SELLER_LISTING_LIMIT` overrides it |
| L-19 | Verified | `L/seller_rules.py:86`, `LT/test_seller_rules.py:166` |

### 3.4 Documents (D)

| ID | Status | Evidence |
|---|---|---|
| D-1, D-2 | Verified | `L/documents.py:59-61` (10 files, 10 MB, 20 pages), `LT/test_documents.py:1` |
| D-3 | Verified | `LT/test_documents.py:326` |
| D-4, D-5 | Verified, **live** | `A/schemas.py:35`, `AT/test_document_reading.py:326`; 15 real documents read on 9 Dec |
| D-6, D-7 | Verified | `A/field_validation.py:69`, `AT/test_field_validation.py:180` |
| D-8 | Unverified | `A/document_source.py:42` sends the whole file; no test of the text-layer or transcript quote rule |
| D-9 | Partly, **live** | `LT/test_facts_and_badges.py:392`. Live on 10 Dec, the August 2026 job card fell back to the upload date although it shows a print date |
| D-10 | Verified | `A/document_reading.py:120`, `AT/test_document_reading.py:598` |
| D-11 | Partly, **live** | `AT/test_document_reading.py:625`. Live false rejection on 10 Dec: the Audi protection certificate's chassis label holds the plate, the VIN-ending check read it as another car |
| D-12 | Verified | `LT/test_facts_and_badges.py:637` |
| D-13 | Partly, **live** | `A/personal_details.py:39`, `AT/test_personal_details.py:22`. Live on 10 Dec, a public evidence quote kept a policy identifier |
| D-14 | Verified, **live** | `LT/test_documents.py:214`; five uploads on the live Audi, 10 Dec |
| D-15 (S) | Verified | `L/documents.py:281`, `LT/test_documents.py:377` |

### 3.5 Checks and badges (C)

| ID | Status | Evidence |
|---|---|---|
| C-1 | Verified, **live** | `L/facts.py:42-106`, `LT/test_facts_and_badges.py:128`; registry citations live 8 and 9 Dec (030, 032, 036) |
| C-2 | Verified | `L/badge_rules.py:205`, `LT/test_facts_and_badges.py:454` |
| C-3, C-4, C-5, C-6 | Verified, **live** | `LT/test_badge_rules.py:233`, `:402`, `:292`, `:270`; both badges on every live listing |
| C-7 | Verified | `L/badge_rules.py:320`, `LT/test_badge_rules.py:506` |
| C-8 | Verified | `L/badge_rules.py:408`, `LT/test_mileage_evidence.py:110` |
| C-9 | Verified | `L/evaluation.py:100`, `LT/test_facts_and_badges.py:503` |
| C-10 | Verified | `LT/test_badge_rules.py:589` |
| C-11 | Verified | `L/schemas.py:494`, `LT/test_facts_and_badges.py:653` |
| C-12 | Verified | `L/badge_rules.py:135`, `W/src/components/badges/BadgeList.test.tsx:62` |
| C-13 | Verified | `W/src/components/seller/Nudges.tsx:47`, `LT/test_badge_rules.py:436` |
| C-14 | Verified, **live** | `W/e2e/car-page.spec.ts:20`; PR #174 on the Niro page |
| C-15 (S) | Verified | `LT/test_check_progress.py:55` |
| C-16 | Verified | `L/trust_rank.py:25`, `LT/test_badge_rules.py:567` |
| C-17 | Verified | `L/badge_rules.py:52`, `:827`; `WK/tests/test_checks.py:600`. The 04:00 schedule fires while the instance is stopped and runs at the next start |
| C-18 (S) | Verified | `L/badge_rules.py:684`, `LT/test_badge_rules.py:341` |
| C-19 (S) | Verified | `L/model_stats.py:22`, `W/.../ModelStatsPanel.test.tsx:18` |
| C-20 (S) | Verified, **live** | `A/colour_review.py:101`, `LT/test_colour_checks.py:44`; one real vision call on 8 Dec |

### 3.6 The assistant (Q)

| ID | Status | Evidence |
|---|---|---|
| Q-1 to Q-5 | Verified, **live** | `AT/test_answers.py:186`, `:343`, `:445`; `LT/test_questions.py:643`; Hebrew and English answers on the Audi, 9 and 10 Dec |
| Q-6 | Verified, **live** | `AT/test_answers.py:807`; "should I buy" declined, 8 Dec |
| Q-7 | Verified | `AT/test_retrieval.py:40` |
| Q-8 (S) | Verified | `L/questions.py:46`, `LT/test_questions.py:705` |
| Q-9 (S) | Verified, **live** | `L/answer_context.py:106`; seller reply on the keys question, 8 Dec |
| Q-11, Q-12 | Verified, **live** | `L/find.py:188`, `A/schemas.py:385` (includes `max_owners`), `LT/test_find.py:62`; find live 8 and 9 Dec. 038 AC-6 (owner filter, live) not yet run |
| Q-13, Q-14 | Verified | `AT/test_answers.py:770`, `:896` |
| Q-15 | Verified | `A/assistant.py:56-77`, `AT/test_answers.py:688` asserts exactly three tools. The requirement text named `search_listings` as an agent tool; corrected in this PR |
| Q-16 to Q-19 (S) | Verified, partly **live** | `LT/test_sell_chat.py:270`, `AT/test_sell.py:299`, `W/e2e/sell-chat.spec.ts:181`. A new plate, a plate photo and chat uploads are not run live (024 AC-24) |
| Q-20 (S) | Verified | `W/e2e/sell-chat.spec.ts:222` |
| Q-21 (S) | Verified, **live** | `L/questions.py:405`, `LT/test_questions.py:962`; asker's remove live, 9 Dec |
| Q-22, Q-23 (S) | Verified | `L/questions.py:432`, `:367`; `LT/test_questions.py:1057`, `:1145`. Seller-side controls not run live (needs Tomer's login) |

### 3.7 Auction (B)

| ID | Status | Evidence |
|---|---|---|
| B-1, B-2 | Verified, **live** | `L/auction_rules.py:11` (500 NIS), `LT/test_bids.py:61`; bids live on the Polo and Audi |
| B-3, B-4 | Verified | `LT/test_bid_concurrency.py:100`, `:202` |
| B-5, B-6, B-7 | Verified | `LT/test_bids.py:33`, `:277`; `W/src/components/auction/useLiveListing.ts:7` (5 s) |
| B-8 (S) | On hold | Needs the price range |
| B-9, B-10 | Verified | `LT/test_close.py:1`, `:140`. No live close with a winner has been watched |
| B-12 | Verified | `LT/test_bids.py:299` |

### 3.8 Notifications (N)

| ID | Status | Evidence |
|---|---|---|
| N-1 | Verified (tests only) | `WK/src/worker/notifications.py:86`, `WK/tests/test_notifications.py:303`. `listing_live` not seen in a mailbox |
| N-2, N-9 (S) | Verified, **live** | `outbid` and `bid_received` arrived in Tomer's mailbox, 9 Dec |
| N-3, N-4 | Verified, **live** | `question_forwarded` and `question_answered` sent, 8 Dec |
| N-5 | Verified (tests only) | `WK/tests/test_notifications.py:242`. Sold emails not seen in a mailbox |
| N-6 | Verified, **live** | `WK/src/worker/notifications.py:71`. A new user gets nothing until they click the SNS link, and sign-up does not tell them |
| N-7 (S) | Partly | `L/notifications.py:157` (list with unread count), `:196` (mark read), `LT/test_notifications.py:701`. No web page calls it |
| N-8 | Verified | `WK/tests/test_notifications.py:326` |
| N-10 (S) | Verified (tests only) | `WK/src/worker/notifications.py:128`. `listing_changed` not seen in a mailbox |

### 3.9 Price range (P)

On hold since 2 Dec (section 10). Verified that nothing exists: no `services/pricing*`, no `get_price_range` tool, nothing in `web/src`.

### 3.10 Retrieval and evaluation (R)

| ID | Status | Evidence |
|---|---|---|
| R-1 | Verified | `A/models.py`; chunk kinds read by `AT/test_retrieval.py` |
| R-2 | Verified | `A/documents.py`, `AT/test_documents.py` |
| R-3 | Partly | Titan Embed v2 at 1024 dimensions is in use (Tomer, 3 Dec). The Titan against Cohere comparison and its ADR do not exist |
| R-4, R-5 | Verified | `A/retrieval.py`, `A/listing_cards.py`; `AT/test_retrieval.py`, `AT/test_listing_cards.py` |
| R-6 | **Not built** | `eval/src/eval/sets.py` loads sets; no set files in the repo |
| R-7, R-8, R-9 | Partly | Metrics, report and judge exist with tests (`eval/tests/`); never run, so no results, no three-way table, no 20 hand verdicts |
| R-10 (S) | Not built | Only if 013b shows a gain |

### 3.11 MCP (M)

| ID | Status | Evidence |
|---|---|---|
| M-1, M-3 | Verified, **live** | `L/mcp_endpoint.py:25`, `LT/test_mcp_endpoint.py:73` asserts the two tools; live tool list, 9 Dec |
| M-2 | Verified | `LT/test_mcp_endpoint.py:275`, without a price range |
| M-4 | Verified | `LT/test_mcp_endpoint.py:49`. Not yet used from Claude as a connector (012 AC-8, Tomer) |

### 3.12 Web UI (W) and languages (I)

| ID | Status | Evidence |
|---|---|---|
| W-1 to W-5, W-10 to W-12 | Verified, **live** | `W/e2e/home.spec.ts`, `car-page.spec.ts`, `selling.spec.ts`, `locales.spec.ts`; browser walk 9 Dec |
| W-6 (S) | Verified, **live** | `W/src/app/[locale]/me/bids/page.tsx`; "My bids" in the 9 Dec walk |
| W-8 (S) | Not built | No notifications page (N-7) |
| W-9 | Unverified | `W/src/components/badges/badge-colours.ts`; no test asserts the icon and word beside each colour |
| W-13 (S) | Verified | `W/src/components/chat/AttachButtons.tsx:46`, `W/e2e/sell-chat.spec.ts` |
| I-1 | Verified | `W/scripts/check-catalogues.mjs`, run in `ci.yml:210` |
| I-2 to I-9 | Verified | `W/e2e/locales.spec.ts:44`, `pages.spec.ts:65`, `LT/test_notifications.py` |
| I-10 | Verified, **live** | Hebrew and English answers on the Audi, 9 and 10 Dec |
| I-11 | Verified, **live** | 036 live check: the same Niro found from English and Hebrew |
| I-12 | Unverified | Seller replies are rendered as typed; no test found |
| I-13 | Verified | `W/e2e/locales.spec.ts:39` (public pages), `W/e2e/selling.spec.ts:222` (signed-in pages) |
| I-14 (S) | Verified | `LT/test_mcp_endpoint.py` |

Hebrew strings added since 7 Dec (`web/messages/ui/he.json`, `web/messages/email/he.json`) still wait for Tomer's review.

### 3.13 Non-functional (NF)

| ID | Status | Evidence |
|---|---|---|
| NF-1 | Verified | `libs/common/src/tb_common/errors.py:1`, both services' `test_http_conventions.py` |
| NF-2, NF-3 | Verified | `A/bedrock.py`, `AT/test_bedrock_failures.py` |
| NF-4 | On hold | Price range |
| NF-5, NF-6 | Verified | `LT/test_registry_card.py`, `AT/test_listing_cards.py` |
| NF-7 | Verified, **live** | `infra/messaging.tf:3-15`; a poison message reached the DLQ after three tries, 8 Dec (011 AC-11) |
| NF-8 (S) | Verified | `L/listings.py:922`, `WK/tests/test_sweeper.py:102` |
| NF-9, NF-10, NF-11 | Verified | `LT/test_bid_concurrency.py`, `WK/src/worker/sweeper.py` |
| NF-12 to NF-15 | Partly | No p95 measurement; single live timings only (section 2, row 5) |
| NF-16 | Not built | No load test of 20 concurrent users |
| NF-17, NF-18 | Verified, **live** | One reader call per file in the 9 Dec hand run; `AT/test_answers.py` |
| NF-19 | Verified, **live** | Judge chain called from the instance role, 8 Dec (ADR 005) |
| NF-20 | Partly, **live** | Sonnet cost recorded per trace; Titan embedding has no price in Langfuse |
| NF-21 (S) | Verified | `infra/budget.tf:4-16` |
| NF-22, NF-23 | Verified, **live** | Spec 011 AC-7, AC-8 and AC-10: closed ports, instance role, no key on the machine |
| NF-24 to NF-26 | Verified | `AT/test_answers.py`, `AT/test_document_reading.py`. NF-26 has the live policy-identifier finding of D-13 |
| NF-27 (S) | Verified, **live** | `deploy/Caddyfile:3-6`; `https://turbobid.oz-ai.click` since 9 Dec |
| NF-28 | Verified | `LT/test_documents.py` |
| NF-29 | Verified, **live** | Answer and reader traces read in Langfuse, 9 and 10 Dec |
| NF-30, NF-31 | Verified | `libs/common/src/tb_common/request_id.py`, `WK/tests/test_lifecycle.py:140` |
| NF-32, NF-34, NF-35 | Verified | `AT/test_migrations.py`, `ci.yml:57` and `:96` (`openapi --check`), `LT/test_contract.py` |
| NF-33 | Verified, **live** | `ci.yml`, `deploy.yml`. On 8 Dec the deploy of `9207bf4` failed at migrations and the previous release kept serving |
| NF-36 (S) | Verified | `infra/README.md` |
| NF-37 | Partly | Plates and the Audi's and Polo's documents are real and in S3 only. But ten demo listings use stock photos of the same model, random prices and estimated mileage (Tomer's 8 Dec choice, status.md) |
| NF-38 | **Not built** | `README.md` lists no sources or licences, and still describes the pre-ADR 008 "due-diligence brief" |
| NF-39 | Verified, **live** | 23-minute full load, 7 Dec |
| NF-40 | Verified | `LT/test_badge_rules.py:267` (`test_037b_ac13_red_needs_each_fact`) |
| NF-41 | Verified, **live** | `deploy/backup.sh`; restore tried on 8 Dec (011 AC-13) |

## 4. Course minimum (`tasks/mid_project.md`)

| Course requirement | Status | Evidence |
|---|---|---|
| At least 2 services over HTTP | Met | listing calls agent (`L/settings.py:14`); the worker calls both |
| OpenAPI contract per service (optional) | Met | `contracts/openapi/{listing,agent}.json`, checked in CI |
| Structured errors and defined failure behaviour | Met | NF-1 to NF-8 |
| Tests with external dependencies mocked, in CI | Met | NF-34; eight required CI jobs |
| CI on every PR, CD to EC2 on merge | Met | `ci.yml`, `deploy.yml`; deploys live since 7 Dec |
| AI feature traced with Langfuse | Met | RAG, a LangGraph agent and MCP, all traced |
| Basic UI for the main flow | Met | Section 3.12 |
| Branches and PRs from day 1 | Met | PRs #1 to #202; `main` protected since 6 Dec |
| Spec up to date, 4 pages | Met with this PR | Section 5 |
| Deployed and working at the review | **At risk** | The budget keeper stops the instance at 01:00, 08:00 and 16:00. It must be started before 13 and 15 Dec (standing approval) |

## 5. Docs drift fixed in this PR

| Where | Was | Now |
|---|---|---|
| `spec.md` NFR cost | "Two LLM calls per document" | One call per document, the odometer photo twice (NF-17, ADR 008) |
| `spec.md` architecture | pricing-service drawn as a running service; the UI calling agent-service | pricing-service dashed and "on hold"; listing-service calls agent-service, as the code does |
| `spec.md` flow and NFR | Price range computed at check time; "pricing down" behaviour | Removed while on hold |
| `spec.md` AI table | `get_price_range` listed as a tool; find me a car as "the same agent" with a `search_listings` tool | Three tools; find is one structured call that fills typed filters, including owner count (038) and hybrid drive (036) |
| `spec.md` documents | Four document types | ADR 008 labels; any file is read |
| `spec.md` data model | `facts` without the registry facts of 030, 032 and 036 | Listed |
| `requirements.md` C-1, G-9 | Registry facts without 030, 032 and 036 | Listed, with the spec that added each |
| `requirements.md` section 7 intro, Q-11, Q-15 | One agent with two jobs; `search_listings` as an agent tool | As built (spec 015) |

**Page count.** Measured by printing to A4 with headless Chrome, both diagrams rendered. At 10 pt with 1.5 cm margins the spec is 4 pages, down from 5 on `main`. At 11 pt with 2 cm margins it is 6, down from 7. It is 1,885 words, down from 2,197. To guarantee 4 pages at 11 pt, about 500 more words would have to go. That is Tomer's call.

## 6. Gaps, by risk to 13 and 15 Dec

Severity: **High** means the staff or recruiters will see it in a 20-minute review. **Medium** means they might hit it. **Low** means hard to notice.

| # | Gap | IDs | Severity | Owner |
|---|---|---|---|---|
| 1 | Site down at review time: the keeper stops the instance at 08:00 and 16:00 | course "deployed and working" | High | Architect starts the instance before each session (standing approval) |
| 2 | The RAG evaluation has never run: no sets, results, three-way table, hand verdicts or embedding ADR. The spec promises the numbers. Real documents now exist (15 files, two cars) | R-3, R-6 to R-9 | High, the only must | Tomer: an hour on the questions and a yes for the Bedrock cost. Then a Builder for 013b |
| 3 | No green Seller badge on any listing. The Audi's claims report gives no verified count, so Seller is yellow and Car grey. The badge story has no positive example | C-3, C-4 (demo data) | High for the demo | Tomer: the official Har HaBituach report for the Audi. Architect re-checks |
| 4 | A buyer can see a policy identifier in a public evidence quote | D-13, NF-26 | High: breaks a stated privacy rule | Builder, `fix/` brief from the Architect |
| 5 | The Audi protection certificate is rejected as another car: its chassis label holds the plate | D-11 | Medium | Builder, `fix/` brief |
| 6 | The sell flow has not been walked live: new plate, plate photo, uploads in the chat; and seller-side reply edit, remove and "Publish as is" | 024 AC-24, Q-16 to Q-23 | High for the demo | Tomer, on the site, with the Architect |
| 7 | README is US-era ("due-diligence brief"): no live URL, architecture, sources or licences | NF-38 | Medium: the first file a reviewer opens | Builder (outside `docs/`) |
| 8 | Sign-up does not say that emails need the SNS confirmation click. A reviewer who signs up and bids gets no email | N-6 | Medium | Builder, small fix |
| 9 | `listing_live`, `listing_changed` and the sold emails have not been seen in a mailbox | N-1, N-5, N-10 | Medium | Architect, live check |
| 10 | No p95 measurement. The 7-page policy took 73.7 s and the worker's 90 s timeout fired, so the read ran twice | NF-12 to NF-16 | Medium | Measure inside 013b; Architect decides the timeout |
| 11 | In-app notifications: API built, no page | N-7, W-8 | Low | Builder, spec 040 (parallel thread) |
| 12 | Hebrew strings since 7 Dec not reviewed | I-1, I-9 | Low to medium | Tomer |
| 13 | Embedding cost missing in Langfuse | NF-20 | Low | Tomer: Langfuse, Settings, Models |
| 14 | MCP not yet used from Claude | M-4 (012 AC-8) | Low; a good demo moment | Tomer |
| 15 | Owner-count filter not checked live | 038 AC-6 | Low | Architect, after deploy |
| 16 | D-9 issue date fell back on a job card that shows a print date; D-8 quote rule untested; L-7, W-9, I-12 have no test | D-8, D-9, L-7, W-9, I-12 | Low | Builder, when convenient |
| 17 | Nightly sync and re-evaluation run late, at the next start | G-1, C-17 | Low | Nobody before 15 Dec |
| 18 | Trigram fusion | R-10 (S) | Low | Cut unless 013b shows a gain |
| 19 | Load test for 20 users | NF-16 | Low | Cut (nobody) unless Tomer wants it |
| 20 | Ten demo listings have stock photos, random prices and estimated mileage, against "real data only". A reviewer who opens one sees a DEMO label | NF-37 | Low to medium | Tomer: keep and say so in the demo, or close them before 15 Dec |
| 21 | Price range | P-1 to P-9, B-8, NF-4 | n/a | On hold, Tomer's call (O-2) |

The cut order in `requirements.md` section 16 is not needed: nothing on the list above calls for cutting a built feature. If 013b cannot finish by 15 Dec, the smallest honest version is the retrieval table on the Audi and Polo documents with the 20 hand verdicts. It runs on fewer cases, and that is Tomer's call.
