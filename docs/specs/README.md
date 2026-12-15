# Build plan

How `docs/requirements.md` is cut into buildable specs, in what order, and the conventions every spec shares. Each spec is one branch and one PR.

## Specs and order

[065 · Final demo task queue](065/README.md) splits the approved journeys into eleven independently reviewable tasks.

[063 · Vehicle knowledge](063/README.md) covers shared model evidence, listing Q&A, search and independent verification.

[060 · Israeli model comparisons](060-registry-insights.md) is ready. Extends 014 and 016 across listing, agent and web.

[051 · Seller disclosure and vehicle history](051-disclosure-and-vehicle-history.md) is specified in five build packages. Start with [051a](051/a-evaluation.md) and follow the dependency table. Product decisions are recorded in [ADR 011](../adr/011-disclosure-and-vehicle-history.md).

```mermaid
flowchart LR
    S1[001 foundation +<br/>listing core] --> S14[014 registry]
    S14 --> S2[002 bids +<br/>close rules]
    S2 --> S3[003 photos, documents +<br/>outbox relay]
    S1 --> S4[004 chunks +<br/>retrieval]
    S1 --> S5[005 worker +<br/>auction close]
    S3 --> S6[006 document reading,<br/>facts + badges]
    S14 --> S6
    S4 --> S6
    S5 --> S6
    S6 --> S8[008 assistant]
    S5 --> S9[009 notifications]
    S6 --> S9
    S2 --> S10[010 web UI]
    S6 --> S10
    S8 --> S10
    S1 --> S11[011 AWS deploy + CD]
    S6 --> S12[012 MCP endpoint]
    S8 --> S13[013 evaluation]
    S8 --> S15[015 find me a car]
    S6 --> S16[016 checks follow-up]
    S16 --> S17[017 check attempts]
    S16 --> S18[018 remove liens]
    S10 --> S20[020 web redesign]
    S15 --> S20
    S20 --> S21[021 sell form +<br/>listing text]
    S21 --> S22[022 unverified mileage]
    S22 --> S23[023 shadcn + Tailwind]
    S23 --> S24[024 sell in chat]
    S15 --> S24
```

**State on 5 Dec 2026.** Requirements are at version 3 (Israel). "Ready" means the spec matches them and can be built. "Stale" means it still describes the US build and must not be handed to the Builder.

| # | Spec | Service | Requirements | State | Track |
|---|---|---|---|---|---|
| 001 | Foundation and listing core: repo layout, CI, users, sessions, plate lookup (first slice), listings, status machine | listing-service | U-1 to U-7, G-8 (two outcomes), L-1 to L-10, L-13, I-2, I-6 | **built**, PR #17 merged 2 Dec | first, alone |
| 014 | Registry: nightly load, all datasets, six lookup outcomes, history, car card | listing-service | G-1 to G-14, L-3, L-14, NF-5, NF-39 | **built**, PR #21 merged 2 Dec (AC-18 and AC-19 wait for the instance) | A, after 001 |
| 002 | Bids, reserve, close rules | listing-service | B-1 to B-10, B-12, NF-9 to NF-11, NF-14 | **built**, PR #24 merged 2 Dec | A, after 014 |
| 003 | Photos and document upload to S3, outbox relay to SQS | listing-service | D-1 to D-3, D-14, D-15, L-11, NF-7 | **built**, PR #31 merged 3 Dec | A, after 002 |
| 004 | Chunks of three kinds, embeddings, fused retrieval with listing isolation | agent-service | R-1 to R-4, R-5 (storage), Q-7, G-13 (chunks), NF-29 | **built**, PRs #35 and #37 merged 3 Dec | B |
| 005 | Worker: queue consumers, retries, auction close scheduling | worker | B-9, B-10, NF-6, NF-7, NF-10 | **built**, PR #20 merged 2 Dec | C |
| 006 | Document reading, facts, badge rules, trust rank, nudges (three parts: 006a listing-service, 006b agent-service, 006c worker) | listing-service, agent-service, worker | D-4 to D-11, D-14, D-15, C-1 to C-14, C-16, C-17, L-7, R-5, NF-2, NF-12, NF-17, NF-40 (musts only; C-15, C-18, C-19, D-13, NF-8 are spec 016) | **built**, PRs #34, #38 and #40 merged 3 Dec | 006a and 006c now; 006b after 004 |
| 007 | Price range | pricing-service | P-1 to P-9 | **on hold** | none |
| 008 | Questions with quotes: ask route and Q&A (008a), the LangGraph assistant behind an internal route (008b). Find me a car is split out | listing-service, agent-service | Q-1 to Q-9, Q-13 to Q-15, NF-3, NF-13, NF-18, NF-25, NF-29 | **built**, PRs #45 and #46 merged 4 Dec | done |
| 009 | Email notifications through SNS, in the recipient's language; the worker's `registry.sync` handler | listing-service, worker | N-1 to N-8, I-9, G-11.b | ready (section 8, 6 Dec) | now |
| 010 | Web UI in Hebrew and English: 010a shell, browse, listing page; 010b sell flow and dashboards; 010c questions | web | W-1 to W-10, I-1 to I-13, B-6, B-7, L-11 | **built**: 010a, 010b and 010c, PRs #47, #52 and #55 merged 5 Dec | done |
| 011 | AWS resources, Postgres on the instance, deploy, CD to EC2 | all | NF-22, NF-23, NF-27, NF-33, NF-36, NF-41 | ready | starts after 001 |
| 012 | MCP endpoint mounted on listing-service (ADR 002) | listing-service | M-1 to M-4, I-14 | ready | last |
| 013 | Labelled sets and evaluation, GPT judge: 013a harness now, 013b sets and real run when documents arrive | eval runner (new), agent-service, listing-service | R-3, R-6 to R-9, NF-13, NF-20, NF-25 | 013a ready (6 Dec); 013b waits for documents and the judge id | 013a now |
| 015 | Find me a car: the model fills the typed filters, card similarity blended with trust rank, top 5 with a "why" line (015a agent, 015b listing, 015c web) | agent-service, listing-service, web | Q-11, Q-12, Q-14, NF-13 | ready (6 Dec) | 015a and 015c now; 015b after 009a |
| 016 | Checks follow-up: document progress, scan against original, model statistics panel and chunk, personal details out of chunks, stuck-listing timeout (016a listing, 016b agent, 016c worker, 016d web) | all four | C-15, C-18, C-19, D-13, NF-8, G-13 | ready (6 Dec) | each part after 009 and 015 merge on its service |
| 017 | Check attempts: a stale or timed-out check cannot write to a newer submission (one PR, listing-service and worker) | listing, worker | NF-6, NF-8, C-9, C-15 | ready (6 Dec) | after 016 |
| 019 | Mileage evidence for a never-tested car: warning at the plate step, a document reading needed to go live, mileage nudge (019a listing and worker, 019b web) | listing, worker, web | L-14, C-8, C-13, D-10, W-3 | ready (6 Dec) | after 017 |
| 018 | Remove liens: no lien report, field or rule (ADR 004). 018a services, 018b web | listing, agent, web | D-4, D-5, C-17, C-18 | ready (6 Dec) | none |
| 020 | Web redesign: dark theme, floating chat bar, auction home with a featured car and the full list, car page with shield badges, price bar and specs table (020a shell, card, chat bar and home; 020b car page). Web only, no contract change | web | W-1, W-2, W-9, W-10, I-1 to I-5, I-13, Q-1, Q-11, B-6, B-7, L-11 | ready (6 Dec) | 020a first; 020b after 020a |
| 021 | Sell form: mileage prefilled from the registry with a floor, title and description written by the model in both languages, 30-day and custom durations, language switch keeps the form, draft strip (021a agent, 021b listing, 021c web) | agent-service, listing-service, web | L-1, L-4, L-15 to L-17, I-12, W-11, W-12, NF-13, NF-29 | **built**, PRs #112, #114 and #113 merged 7 Dec | done |
| 022 | Unverified mileage is marked down, not blocked: a listing with no mileage source goes live with a yellow History badge (`history.mileage_unverified`); replaces 019's `mileage_evidence_missing` block (one PR: listing-service, worker tests, web wording) | listing, worker, web | L-14, C-6, C-8, C-13 | **built**, PR #115 merged 7 Dec | done |
| 023 | Web UI on shadcn/ui and Tailwind: every control a shadcn component, every CSS module replaced by Tailwind classes, same look and layout, tokens stay the single source (023a foundation and shell, 023b public pages, 023c account and seller pages, 023d cleanup) | web | W-1 to W-12, I-1 to I-5, I-13 | built (8 Dec), AC-16 open | 023a first; 023b and 023c in parallel; 023d last |
| 024 | Sell in chat (ADR 006): the home bar routes "sell my car" to a chat that reads the plate (typed or from a photo), collects the details and creates the draft on the seller's click; a seller sells at most 3 cars and has one open listing per car; photos, documents and submit in the chat (024a agent, 024b listing, 024c web) | agent-service, listing-service, worker, web | Q-16 to Q-20, L-18, L-19, W-13, Q-6, NF-24, NF-25, NF-29 | ready (8 Dec) | Exterior colour from 024d resumes in 029 |
| [029](029-three-source-colour.md) | Compare the paint seen in the gallery with the accepted vehicle licence and transport registry. Buyer and seller see the original labels and any conflicting pair. | agent-service, listing-service, worker, web | C-20, C-6, C-10, C-12, L-11, D-14, D-15 | implementation and review | 027 and 028; listing migration follows 030 |
| 030 | The assistant answers from every registry value the listing page shows: fuel, trim, gearbox, body type, seats and engine values become registry facts (amends 006a F-2), with a one-off fill for existing listings | listing, agent, web | C-1, Q-2, Q-3, Q-14 | ready (8 Dec) | none |
| 031 | A question the sources answer in part keeps its cited part: new `partly_answered` outcome, the rest goes to the seller, whose reply is shown beside it | agent-service, listing-service, web | Q-2 to Q-5, Q-9 | ready (8 Dec) | none |
| [032](032-registry-equipment-facts.md) | The assistant answers about list price, airbags, weight and safety systems: they become registry facts (amends 006a F-2), with a one-off fill for existing listings; licence validity is answered from the test validity date | listing, agent, web | C-1, Q-2, Q-3, Q-14 | merged (8 Dec, PR #154), live check passed | 030; listing migration 0018 |
| [033](033-question-management.md) | The seller removes a question and edits their own reply, the asker removes their own question, and a fact citation shows its readable label and value instead of the raw quote | listing-service, web | Q-21, Q-22, Q-5, Q-9 | merged (9 Dec, PR #158), live check passed except the seller-side controls | 032; listing migration 0019 |
| [034](034-publish-partial-answer.md) | The seller publishes a partly answered question as it is with one button: new `accepted_by_seller` status; the answered part shows on the verified tint and the unanswered part on light grey, on both pages | listing-service, web | Q-23, Q-4, Q-5 | ready (9 Dec) | 031, 033; next listing migration |
| [035](035-more-emails.md) | The seller gets an email for every bid and every bidder gets one when a live listing's documents or badge colours change; the live email names the documents that would help and the outbid email gives the next minimum bid | listing-service, worker | N-9, N-10, N-1, N-2, N-5 | ready (9 Dec) | 009; next listing migration, after 034 if it merges first |
| [036](036-hybrid-drive-technology.md) | A hybrid is shown, found and answered as a hybrid: the spec sheet's drive technology becomes an enum on the car card, a registry fact, a row on the page, part of the listing card, and the fuel filter matches through it | listing-service, web | I-7, C-1, Q-2, Q-12, R-5 | ready (9 Dec) | after 012 merges (same service); next listing migration |
| [037](037-two-badges-overview.md) | The fact catalogue and the two badges (ADR 008): any document is read as a whole file into catalogue facts with nothing private stored; Seller and Car badges over the seller's ownership window, with notices; two badges on every surface. Parts merge into the integration branch `feat/037-two-badges`, then one PR to `main` (037a agent and eval, 037b listing and worker, 037c web) | all four, eval runner | D-1, D-4 to D-11, D-13, C-3 to C-5, C-12, C-13, C-16 to C-18, NF-17, NF-26, W-1 to W-4 | ready (9 Dec) | three parts in parallel; listing migration after 036's if that merges first |
| [038](038-owner-count-filter.md) | Owner count ("hands") filter for find me a car: `max_owners` in F-1, the prompt mapping, the list-route parameter, the why line and the chip | agent, listing, web | Q-11, Q-12, Q-14 | ready (10 Dec) | none |
| [039](039-photo-finish.md) | Photo Finish restyle of the whole web app: paper and ink theme, vermilion brand rule, lilac agent, bundled Barlow/Heebo/Plex fonts, editorial masthead. Visual only, no contract change | web | W-1 to W-13, I-1 to I-5, I-13 | implementation and review (10 Dec) | after 038 |
| [040](040-notifications-list.md) | In-app notifications: a `path` on each item of the existing list route, a header bell with the unread count, the `/me/notifications` page that marks all read | listing, web | N-7, W-8 | ready (10 Dec) | 039 (merged 10 Dec) |
| [041](041-sell-and-licence-fixes.md) | Wrong-car licences (unconfirmed licence blocks, a blocking licence contributes no facts, reader plate quote check) and sell-chat fixes (`current_car` for "my Audi", unsupported duration, card language, speaker label, typing before load). Amends 024 SL-5 and the C-2 block | agent, listing, web | C-2, D-6, Q-17, Q-19, L-4, I-13 | ready (10 Dec) | none |
| [042](042-policy-coverage-dates.md) | Policy coverage start and end facts with a glued-text-layer date quote check, and a code scrub of policy, claim, customer and account numbers in quotes. Amends 037a | agent, web | D-5, D-13, NF-26 | ready (10 Dec) | none |
| [043](043-full-document-text.md) | Full document text (ADR 009): every read document is transcribed after the check and stored as-is; transcript chunks built from guarded text; one code guard masks private details and VINs in every buyer output and in what the model and Langfuse see; consent notice at upload; retention on delete and close | agent, listing, worker, web, libs/common, infra | D-8, D-12, D-13, D-16, D-17, R-1, R-2, NF-26, NF-41, NF-42 | ready (10 Dec) | 042 on `main` |
| [044](044-bid-cap-and-confirm.md) | Bid safety after the 10 Dec incident: a ₪5,000,000 maximum bid in the bid route (`422 bid_too_high`) and the web form, a confirm dialog before any bid is sent (Confirm / Edit), and the prefilled minimum selected on focus so typing replaces it; starting price between ₪500 and ₪5,000,000 and reserve at most ₪5,000,000 on the routes, the sell chat and the form | listing, web | B-13, B-14, B-15, L-20, B-2, B-6, W-2, Q-17 | ready (10 Dec) | none |
| [045](045-badge-evidence-fixes.md) | Badge evidence fixes from the live Audi. Part R (agent): licence values verified on a label-less text layer, claims periods named by insurance year take printed policy dates, a garbled text layer still counts as the original PDF, a document naming the listing plate is never `other_car`. Part D (listing, web): coverage counts only required sources, `licence_incomplete` names the failed fields, claims gaps show their dates | agent, listing, web | C-2, C-12, C-13, C-17, C-18, D-6 | ready (10 Dec) | none |
| [046](046-canvas-review-fixes.md) | Canvas review fixes: home masthead becomes a carousel of real live cars, car page drops the colour check box, wider bid box, document facts collapsed into one section, Q&A shows 3 then see more (3, 5, rest), big logo on sign-in and sign-up | web | HM-1 to HM-5, TB-6 | ready (10 Dec) | none |
| [047](047-assistant-car-scope.md) | The assistant answers about the car (ADR 010): policies, claims reports and `other` documents feed only the badge rules; they leave the answer context, the search, the buyer's evidence section and MCP; insurance questions go to the seller; accident questions are answered from the badge reasons; one migration removes stored sentences that cite them | listing, agent, web | Q-2, Q-4, Q-6, D-12, M-2, NF-24 | ready (11 Dec) | none |
| [055](055-sell-plate-first.md) | The sell chat takes the plate first: a bare plate is read by code, and nothing else is asked for or kept until the plate is valid. Amends 024 SL-5 and SW-6 | listing, web | Q-16, Q-17, L-2 | ready (13 Dec) | none |
| [056](056-seller-view-of-forwarded-questions.md) | Forwarded questions address the seller in the page locale. Keep buyer-safe wording and the original question language. | web | Q-4, Q-5, W-4, I-6 | specified (13 Dec) | 059D and Demo D |
| [057](057-stored-translations.md) | Translate is instant ([ADR 012](../adr/012-stored-translations.md)): a question and a seller's reply are translated once, when written, through the outbox and the worker; the translation is stored and sent with the question, so a press makes no request. The press-time route stays as the fallback and stores its result. One backfill command. Amends 040b TR-1 to TR-3 | listing, worker, web | I-12, Q-4, Q-5 | ready (13 Dec) | none |

After 001, three tracks run at the same time because each touches a different service: **A** listing-service (014, then 002, then 003), **B** agent-service (004), **C** worker (005). Two specs on the same service never run in parallel: they would collide on that service's contract file.

011 starts right after 001 so that every later spec lands on a system that is already deployed. 012 is first to go if time runs short.

## Conventions for every spec

**Repo layout**

```
services/listing/     FastAPI app, its migrations, its tests
services/agent/
services/pricing/      on hold
services/worker/
libs/common/          shared Python package: errors, logging, request id, session check, settings
web/                  Next.js
contracts/openapi/    <service>.json, generated from the code and committed
docs/
.github/workflows/
```

**Stack:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2, Alembic, pytest, ruff. Postgres 16 with pgvector.

**Database:** one Postgres database on the instance (no RDS), one schema per owning service (`listing` and `registry` for listing-service, `agent` for agent-service). A service reads and writes only its own schema; anything else goes through the owner's HTTP API. Each service runs its own migrations.

**HTTP**

- Public routes live under `/api/v1`. Routes for other services live under `/internal/v1` and are never exposed by the reverse proxy.
- Errors are RFC 9457 `application/problem+json` with `type`, `title`, `status`, `detail`, `code` and `request_id`. Validation errors add `errors: [{field, message}]`. The `code` values are listed in each spec and are part of the contract. Four codes belong to every service and are not repeated per spec: `internal_error` (500), `not_found` (unknown route), `method_not_allowed` (405), `payload_too_large` (413).
- Every request carries `X-Request-Id`; a service creates one if it is missing, logs it on every line, and passes it on to HTTP calls and queue messages.
- `GET /healthz`, at the root and not under `/api/v1`, returns `200` when the service and its database are reachable.

**Identity:** listing-service issues the session. Other services verify it with the shared helper in `libs/common`; they never issue or change it.

**Values:** ids are UUIDs. Money is whole NIS as an integer. Distances are kilometres. Plates are stored as digits only. Times are UTC, ISO 8601 in JSON, compared using server time only.

**Events:** a service that changes state and must announce it writes the event to its `outbox` table in the same transaction (ADR 001). It never calls SQS inside a request. One SQS queue carries all events; the message body is `{event_type, payload}` and `event_type` is also a message attribute. Delivery is at least once and unordered, so every handler must be safe to run twice.

**Approved libraries:** uvicorn, psycopg 3, hatchling (build only), boto3, moto (tests), httpx, argon2-cffi, pypdf, Pillow (agent-service only, to scale images down before a model call; approved 3 Dec with spec 006b), python-multipart (FastAPI needs it to parse file uploads; approved 3 Dec with spec 003), pgvector, langfuse, langgraph, `fastapi-mcp` (ADR 002; the official MCP Python SDK in tests only), one of LightGBM / CatBoost / XGBoost (when 007 resumes), scikit-learn, pandas. Infrastructure is Terraform. Anything else of similar weight needs the Architect's yes.

**Test data:** fixtures in tests may be small made-up rows. The real-data rule is about what the demo shows, not about unit tests.

**Tests:** external systems (Bedrock, S3, SQS, SNS, data.gov.il) are mocked. Postgres is real, in a container, locally and in CI. Test names or docstrings carry the requirement or acceptance-criterion id they cover.

**Languages:** services return codes, enum values and data, never translated sentences (I-6). The web app owns the Hebrew and English message catalogues; the two places that render text outside the web app (emails in 009, MCP results in 012) read the same catalogue files. Text typed by users is stored and returned exactly as typed.

**Logs:** JSON, one line per event, with `service`, `request_id`, `level`, `message`. No passwords, session tokens or document text in logs.
