# Changelog

Versions follow `v0.MINOR.PATCH`: a new feature bumps MINOR, a fix bumps PATCH.

## Unreleased

### Added

- Evaluation runner (spec 013a), a new workspace package in `eval/`: `python -m eval run [extraction] [retrieval] [answers] [--partial] [--label] [--yes]` checks the labelled sets in `eval/sets/` before any call (schema, unique ids, `reviewed: true`, the R-6 counts unless `--partial`), prints the model calls and estimated cost and stops without `--yes`, then grades document reading (field exact match per type), retrieval (recall@5 for vector, full-text and fused, Hebrew and English) and answers through the public ask route as an evaluation user (outcome, facts, cited sources, injection marker), judges each answer's faithfulness with a GPT model on Bedrock's Converse API (`JUDGE_MODEL_ID`; empty means not run), reads latency and cost from Langfuse and scores every case there, and writes `eval/results/<date>-<commit>-<label>.json` and, for a full run with the judge, `docs/evaluation.md`. A failing case never stops the run; a missed target exits non-zero. New settings `EVAL_USER_EMAIL` and the SSM secret `EVAL_USER_PASSWORD`; `JUDGE_MODEL_ID` becomes an SSM parameter once set. The sets themselves come with spec 013b
- agent-service removes the owner's personal details from a document's text before storing it as chunks: the reading call also lists the names, ID numbers, addresses and phone numbers on the pages, and a code pass removes any Israeli ID number (check digit) or phone number the model missed. Each becomes `[הוסר]` or `[removed]`; the plate and VIN are kept, and the reading's fields are unchanged (spec 016b, D-13)
- Web UI for check progress and model statistics (spec 016d): while a listing is `checking`, the seller's status page lists each document with its file name, its type once known, and its check status in words and icon (waiting, being read, read, could not be read), refreshed by the page's poll (C-15); the listing page shows a neutral panel after the badges, "About the 2019 Mazda 3 in Israel", with the registry's car count, recall campaigns, median mileage at the last annual test, leasing or rental share, median owner count and the figures' date, and no panel when there are none (C-19). Reads `check_status` and `model_stats`, which spec 016a adds to listing-service; until then nothing extra shows
- "Find me a car" in listing-service: `POST /api/v1/listings/find` turns a visitor's words into filters (agent-service), keeps the live listings that match, ranks them by listing-card similarity blended with the trust rank, and returns up to 5 browse cards, each with a "why" line built from the listing's facts in the request's language. No sign-in; 20 requests an hour per user, or per address (stored only as a salted SHA-256) when signed out; each request is kept in `find_requests`. `GET /api/v1/listings` gains the same filters: `min_year`, `body_type`, `fuel`, `gearbox`, `min_seats`, `no_red`, `green`. The registry's body type (`merkav`) is mapped to a body type, unknown values logged once per load. New settings `ADDRESS_HASH_SALT` (an SSM secret, required) and `FIND_RATE_LIMIT_PER_HOUR` (spec 015b)
- Web UI for "find me a car": on the live browse page, above the filters, a visitor describes the car in their own words (Hebrew or English) and gets the filters that were applied as chips in the page's language, then up to 5 live cards, each with its "why" line in the request's language. No match, `429` (the wait in minutes) and `503` each have their sentence. Calls `POST /api/v1/listings/find`, which spec 015b adds (spec 015c)
- agent-service `POST /internal/v1/find/filters`: one Claude call turns a visitor's description of the car they want, in Hebrew or English, into the typed search filters (price cap, year, body type, fuel, gearbox, seats, make, badges), the free-text part and the request's language; every value is checked against the filter set and a bad one is dropped and reported, never passed on. Traced in Langfuse as `find_filters`; `FIND_MODEL_ID` picks the model (spec 015a)
- Notification records for email (spec 009a): listing-service writes each email in the recipient's language (`web/messages/email/{he,en}.json`, dates in Israel time and prices through Babel) when the worker records it (`POST /internal/v1/notifications`, unique per event, user and kind, so a repeat returns the stored record and whether it was sent), marks it sent (`PUT /internal/v1/notifications/{id}/sent`) and gives the worker a user's email (`GET /internal/v1/users/{id}`). Sign-up now emits `user.created`, a failed check emits `listing.check_failed`, and `auction.closed` carries `request_id`. Users can list their notifications with an unread count and mark them read (`GET /api/v1/users/me/notifications`, `POST /api/v1/users/me/notifications/read`). New setting `SITE_BASE_URL`; new dependency Babel
- Email notifications from the worker (spec 009b): `user.created` subscribes the user's email to the SNS topic with a filter on their user id; `listing.live`, `listing.check_failed`, `bid.placed` (the outbid bidder), `question.forwarded`, `question.answered` and `auction.closed` (winner and seller, or the seller with the reason) each record a notification in listing-service, publish it once to that user, and mark it sent. SNS is retried twice, then the message is redelivered. An event type can now have several handlers, run in order (`listing.live` schedules the close and emails the seller). `registry.sync` starts the registry load (`202` or `409 load_in_progress`). New setting `NOTIFICATIONS_TOPIC_ARN`

### Fixed

- Hebrew car names no longer repeat the make ("מאזדה מאזדה 3") when the registry's Hebrew model name already starts with it, in the web UI and in the listing card used for retrieval

## v0.4.0 - 2026-12-06

### Added

- Web UI for sellers and bidders: sell a car from its plate (the registry's card and each lookup outcome, the listing form checked against spec 001's limits), photos and documents with per-file progress, errors and delete, submit and a status page that follows the check to `live` (badges, nudges with an upload action, file names and unverified facts) or `check_failed` (the reason, the licence fields that differ, submit again); my listings and my bids. The seller's `GET /api/v1/listings/{id}` now also lists the registry and seller `facts`, so its badge reasons name their sources (spec 010b)
- Web UI for questions: the listing page lists published questions, newest first, with each answer sentence's quotes and sources (document type and page, registry or seller fact, seller's statement, "about this model"); a signed-in buyer asks from one box at the bottom of a live listing and sees the answer without a reload; "not provided" says the question went to the seller, and which document would answer, in the question's own language; the seller replies from the listing page or from the questions waiting on "My listings", and the reply shows as the seller's statement, not verified (spec 010c)
- Deploy to AWS, ready to apply once the instance is released: Terraform for the Elastic IP, security group, bucket, events queue with dead-letter queue, notifications topic, scheduler group with the nightly `registry.sync` and `badges.reevaluate` schedules, the instance policy and the SSM parameters (`infra/`); a bootstrap script for Postgres 16 with pgvector, Caddy and the service user, systemd units for the five processes, the reverse proxy that answers `404` to every `/internal/` path, and a nightly database dump to S3 (`deploy/`); a Deploy workflow that deploys each merge to `main` into a new release, checks health and rolls back on failure, and is skipped with a notice until the `EC2_HOST` and `EC2_SSH_KEY` secrets exist. The worker's example settings now use `us-east-1` (spec 011)

### Fixed

- English car names no longer repeat the make ("Mazda MAZDA 3") when the registry's commercial name already starts with it, in the web UI and in the listing card used for retrieval
- Dates and times in the Hebrew web UI read in a scrambled order (for example in bid history, questions and "data as of"): the Hebrew month name and punctuation were forced left to right. Dates now use numeric fields only in both locales, `5.12.2026, 17:09` in Hebrew and `05/12/2026, 17:09` in English (I-5.a)
- `GET /internal/v1/registry/load/{run_id}` could report a run that was just finishing as `failed` with error `interrupted`: it read the run row, and by the time it checked the run's lock the run had committed its result and released the lock. It now checks the lock first, then reads the row (G-11.a)

## v0.3.0 - 2026-12-05

### Added

- Web UI (`web/`, Next.js): Hebrew and English with right-to-left layout and a language switch that keeps the page; sign up, sign in and sign out; browse with filters, sort and closed auctions; the listing page with photos, the three badges and their sources, car facts, document facts and the live auction panel with bidding and bid history. New settings `LISTING_API_URL` and `AGENT_API_URL` (spec 010a)
- Questions on a live listing: a signed-in buyer asks (`POST /api/v1/listings/{id}/questions`), listing-service sends the buyer-visible facts, badges and the seller's earlier replies to agent-service and stores the answer; "not provided" questions go to the seller (`question.forwarded`), whose reply (`POST /api/v1/questions/{id}/reply`, `question.answered`) is published and used for later questions. Public Q&A list, the seller's awaiting-reply list, 10 questions an hour per listing, `503 ai_unavailable` when agent-service fails. New settings `AGENT_SERVICE_URL` and `ANSWER_TIMEOUT_SECONDS` (spec 008a)
- agent-service answers a buyer's question on a listing (`POST /internal/v1/answers`, called by listing-service): a LangGraph assistant on Claude with three tools (`get_facts`, `search_chunks`, `ask_seller`), at most 5 tool steps and a forced final answer, and a quote check in code that keeps only sentences whose quotes are found word for word in a source the tools returned. Outcomes `answered`, `not_provided` (with the document that would answer) and `declined`; one Langfuse trace per question. New optional settings `ANSWER_MODEL_ID` (defaults to `DOCUMENT_MODEL_ID`), `ANSWER_STEP_MAX_TOKENS`, `ANSWER_FINAL_MAX_TOKENS`, `ANSWER_EFFORT`; new dependency `langgraph` (spec 008b)

### Fixed

- The listing page showed the seller's stated mileage as registry data in a badge reason's sources. `GET /api/v1/listings/{id}` now lists the registry and seller facts (`facts`: id, source, name, as of; no value), and each source line names the fact's own source: the registry with its date, "stated by the seller", or the document (C-12.a)

## v0.2.0 - 2026-12-03

### Added

- Photos and documents: upload to a private S3 bucket, photo streaming with cache headers, `photos` on listing responses; submit now needs at least one photo. The outbox relay (`make run-relay`) sends listing-service events to SQS (spec 003)
- Facts and badges: submit copies the registry card and the seller's mileage as facts; internal routes store a document's reading and evaluate a listing into the Identity, History and Condition badges with reasons, coverage, nudges, the trust rank and the listing card text; listings show badges, the mileage label, the registry data date and their read documents' verified facts; `web/messages` holds the badge labels in Hebrew and English (spec 006a)
- agent-service: document chunks, listing cards and per-model statistics embedded with Titan Embed v2, fused vector and full-text retrieval that never crosses listings, and `make reembed` for a model change (spec 004)
- Document checks in the worker: `listing.created` reads the uploaded documents through agent-service (up to 5 at once), evaluates the badges and moves the listing to `live` or `check_failed` (`licence_mismatch`, `ai_unavailable`, `internal_error`); `document.added` and `document.removed` refresh a live listing's badges; `badges.reevaluate` re-evaluates every live listing. New setting `AGENT_SERVICE_URL` (spec 006c)
- agent-service reads one uploaded document (`POST /internal/v1/documents/read`): fetches it from S3, classifies it, extracts its type's fields with quotes on Claude through Bedrock, validates them in code, and stores its text as chunks. New required setting `DOCUMENT_MODEL_ID`, optional `DOCUMENT_MAX_OUTPUT_TOKENS`; smoke script `python -m agent.read_folder` (spec 006b)

## v0.1.0 - 2026-12-02

### Added

- Foundation and listing core: accounts and sessions, create and submit a listing, browse, structured errors, OpenAPI contract checked in CI (spec 001, PR #17)
- Worker service: closes auctions on schedule from queue messages (spec 005, PR #20)
- Vehicle registry: loads the Israeli Ministry of Transport open datasets through the data.gov.il API and serves a vehicle card by plate (spec 014, PR #21)
- Bids, reserve price and auction close rules (spec 002, PR #24)
