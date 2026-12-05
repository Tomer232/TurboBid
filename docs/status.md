# Status

| | |
|---|---|
| Last session | 2026-12-05 |
| TurboBid `main` synced to | 2a0242e (PR #55 merge). Last tag `v0.3.0` on 008087b |
| Course repo synced to | a695045 (checked 4 Dec, no change; `tasks/mid_project.md` unchanged since 25 Nov) |

## In progress
- **Built and merged on 4 and 5 Dec, all CI green:** 008a (PR #45), 008b (PR #46), 010a (PR #47), the C-12.a seller-fact fix (PR #49), 010b (PR #52: sell from the plate, uploads, check status, my listings, my bids), 010c (PR #55: questions, answers with quotes and seller replies on the web). The web UI slices of spec 010 are all built. Questions with quotes work end to end in code; **not yet run on real Bedrock**
- **Released `v0.3.0` on 5 Dec** (PR #51, tag on 008087b): 008, 010a, the C-12.a fix. `Unreleased` holds 010b and 010c
- **Next:** the Hebrew date fix below, then 009 (emails), find me a car (its own spec, cut-order item 2), 013, and the 006 follow-up (C-15, C-18, C-19, D-13, NF-8). Spec 011 (deploy) still waits for staff's answer on the instance, and is the course minimum most at risk for 15 Dec

### Decisions made on 4 and 5 Dec
- Tomer: 008 and 010a built in parallel; find me a car (Q-11, Q-12) gets its own later spec; Q-9 is in 008; Claude Sonnet 5.5 answers questions
- Tomer: 010a merged before his review of the Hebrew; he reviews `web/messages/ui/he.json` in a follow-up PR. 010b merged on the same terms
- Architect: accepted 010b's open choices (PR #52): `plate_already_listed` shown for the whole form, 600 ms lookup debounce, uploads stay open on `check_failed`, nudges grouped by type, draft and closed pills on `surface-2`, bid standing colours, a loading line instead of skeleton blocks, document statuses on a live listing refresh on reload
- Architect: listing-service owns the public ask route and calls agent-service's internal `POST /internal/v1/answers` with the buyer-visible context; agent-service never calls back
- Architect: the quote check normalises only NFC and whitespace; a citation must name a source a tool returned in the same run
- Architect: `langgraph` approved. It pulls in `httpx2` through `langsmith`, and Starlette's TestClient then uses `httpx2` in every service's tests; one listing test now clears the cookie jar first (PR #46)
- Architect: `409 embedding_model_mismatch` from the answers route stays a 409; listing-service stores the question as `failed`
- Architect: UI strings live in `web/messages/ui/<locale>.json`, apart from the badge catalogue listing-service reads (spec 010 I-1.a)
- Architect: until the design copy is refreshed, badge colours reuse the verified, seller, flag and muted tokens; Hebrew type is IBM Plex Sans Hebrew (spec 010, section 2)

### Decisions made on 3 Dec
- Tomer: Titan Embed v2 at 1024 dimensions; the Titan against Cohere comparison (R-3) moves to spec 013 and uses the `reembed` command
- Tomer: spec 006 covers every must and no should; Claude Sonnet 5.5 reads documents; no real documents yet, so prompts are written from the field table
- Architect: no approximate vector index. Every search ranks one listing's chunks or at most 200 cards, so the ranking is an exact scan; an HNSW index filters after its scan and can return short (spec 004, AC-19)
- Architect: a licence that contradicts the registry on a live listing is stored as "another car's document" and does not un-publish the listing (006 overview)
- Architect: undated inspection and invoice readings stay off the mileage timeline, so a missing date can never give red (006a AC-24)
- Architect: `python-multipart` (listing-service) and Pillow (agent-service) approved
- Architect: document calls use Bedrock `InvokeModel` with the Messages format and structured outputs. Claude Sonnet 5.5 rejects a forced `tool_choice`, any non-default `temperature` and disabled thinking, and the Converse document block passes only a PDF's extracted text (006b BR-1, BR-2)

### Open risks, all waiting for a real Bedrock run with real documents
- Every request shape in 006b comes from documentation, not from a call that succeeded. The smoke script `python -m agent.read_folder <folder>` is the first real test; it needs Tomer's yes (it costs model calls), his documents, and the instance role widened to the Sonnet model
- How well `pypdf` extracts right-to-left Hebrew from a real PDF is unknown. If the text comes out reversed, chunks and full-text search hold reversed text; the fallback is to send every PDF as a file
- `DOCUMENT_MODEL_ID` in `services/agent/.env.example` is a placeholder. The documented Bedrock id is `anthropic.claude-sonnet-5-5`; whether this account needs a regional prefix such as `us.` is not checked
- The seat count on the listing card reads a spec-sheet column (`mispar_moshavim`) that was not verified against the full dataset; it is left out when absent

### Carried forward for later specs
- Spec 011: the listing card reads `web/messages` from the repo root, so the instance needs the repo checkout; it also creates the nightly `badges.reevaluate` schedule, widens the instance role to the Sonnet and judge models, and settles the region (`.env.example` says `us-east-1`, the worker's says `il-central-1`; the account is `us-east-1`)
- Spec 008 answer model: `ANSWER_MODEL_ID` falls back to `DOCUMENT_MODEL_ID`; the forced final call sends `tool_choice: none`, from documentation, not a real call
- English listing-card names repeat the make ("Mazda Mazda 3"): listing-service joins make and commercial name. Small `fix/` later
- **Hebrew dates read jumbled** ("5 17:09 ,2026 בדצמ׳"): every date is wrapped `dir="ltr"` (010 I-4.a), but a Hebrew date carries a Hebrew month name. Fix: in `he`, format dates and times numerically (`5.12.2026 17:09`), which reads right inside an LTR wrapper and keeps I-4; a `fix/` brief
- Citation `source_id` format (`fact:<uuid>` and the rest) is fixed by spec 008 QB-6 but typed only as a string in the contract; the web app strips the prefix. State it in the contract when 008 is next touched
- L-14's odometer warning on the sell form is not built (not in 010b's section); add it to 010c or the 006 follow-up
- Loading states use a line, not the design README's skeleton blocks (010a, 010b)
- `test_registry_load.py::test_g11a_load_route_defaults_and_validation` failed once in CI and passed on re-run (PR #49): a flaky test, needs a `fix/` brief
- `docs/design/` is still the US-era copy (three claim levels, no badge colours, no Hebrew face): refresh it from the design system
- Spec 009: the `auction.closed` event carries no `request_id`, unlike `listing.live` and `bid.placed`
- Uploads hold the listing row lock during the S3 write, so a bid on a live listing waits for a concurrent upload on that listing. Accepted for the demo; revisit only if NF-14 is missed
- agent-service embeds inside the document's database transaction, so one connection is held while Bedrock answers. Accepted at demo scale
- Full-text search is exact-word: a Hebrew word with a prefix letter does not match its bare form. The vector ranking covers it; trigram matching (R-10) is decided in spec 013

### Housekeeping
- The AWS connector was disconnected all of 3 Dec ("connection was invalidated"). Tomer must reconnect it in the connector settings before any AWS read; nothing was read from AWS this session
- Local test notes: use `127.0.0.1`, not `localhost`, in `TEST_DATABASE_URL`. Two tests fail now and then on Windows only and pass in CI: `test_bid_concurrency::test_ac8` (tied timestamps) and `test_lifecycle::test_w7_messages_received_during_shutdown_are_released`. The agent tests use the database `<name>_agent`, created once with the `vector` extension (`services/agent/README.md`)
- Three folders under `.claude/worktrees` could not be deleted on Windows ("permission denied"). Git no longer tracks two of them; all can be deleted by hand

## Local setup (Tomer's Windows PC, 2 Dec)
- No Docker on this machine. Tests use Postgres 18 inside WSL Ubuntu (CI uses 16), reached at `127.0.0.1:5432`. WSL stops when idle, so hold it awake during a run (`wsl.exe -d Ubuntu -- sleep 600 &`). The 96 tests of spec 001 pass in about 2.5 minutes
- pgvector 0.8.1 is installed in WSL for Postgres 18 (2 Dec) and Postgres lists `vector` as available. The `turbobid` role is not a superuser, so whether it can run `CREATE EXTENSION vector` itself is not yet verified: spec 004 must settle who creates the extension, locally and on the instance
- The Architect reaches AWS through the AWS connector, as Tomer's course user. Account id, instance ids and addresses are not written in this public repo; the Architect reads them from the account each session

## AWS account, read on 2 Dec (nothing changed)
The course account, us-east-1, shared by the whole class. Tomer has two stopped instances there:

| | AgroPilot instance | RAGFlow instance |
|---|---|---|
| Size, disk | t3.medium, 20 GB | t3.xlarge, 50 GB |
| Elastic IP | yes | none |
| Instance role | its own | its own, Bedrock only |
| Open to the internet | port 3000 | nothing (22 and 80 from one address) |

- **Decision (Tomer, 2 Dec):** TurboBid deploys on the RAGFlow instance, and only after staff confirm it may be overwritten (the course still gives tasks on it). Until then, build locally. **AgroPilot is not touched:** its instance, Elastic IP, bucket and role stay as they are
- The RAGFlow instance role allows only `amazon.nova-pro-v1:0` and `amazon.titan-embed-text-v2:0`. Spec 011 must widen it to the product model and the judge model
- The RAGFlow instance has no Elastic IP: spec 011 allocates a new one (the account allows it)
- Bedrock in this account lists Claude Sonnet (4.5, 4.6, 5, 5.5) but no GPT-4: only `openai.gpt-5.4` and newer, and `openai.gpt-oss-*`. See "Needs Tomer"

## Done
- `CLAUDE.md` working agreement
- `docs/requirements.md`: every FR and NFR, all open questions decided
- ADR 001: transactional outbox
- Design system, copied to `docs/design/`
- All build specs, 001 to 013: `docs/specs/README.md` has the plan and the order

## Approved
- **Course staff approved the spec on 2 Dec 2026.** Building may start. `docs/spec.md` v3 is merged (PR #5)

## Decisions from staff, 2 Dec
- **No RDS.** Postgres 16 with pgvector runs on the EC2 instance, localhost only, with a nightly dump to S3 (spec 011, H-5 and H-6)
- **Models:** Claude Sonnet or lower, GPT-4 or lower. We use Sonnet for the product and GPT as the evaluation judge
- **MCP:** no separate mcp-server. listing-service mounts the endpoint itself and exposes two read-only operations by allow-list (ADR 002)
- **Accounts:** sellers (and bidders) must create an account, kept as lean as possible for a proof of concept: email, display name, password. No email verification, no password reset, no profile page. This is what U-1 to U-7 and spec 001 already say

## To do, in order
1. [x] Realign `docs/requirements.md` to spec v3: done 2 Dec, version 3. Hebrew and English are both first-class (section 14, decided 2 Dec). Tomer approved the Architect's choices. Open items O-1 to O-4 are in its section 17
2. [ ] Rewrite the stale build specs, using the ID map in requirements section 18. Done: 001, 002, 003, 004, 006 (a to c), 011, 012, 014 (registry, new). Still stale: 008, 010, 013. 009 needs the email-language rule (I-9). 007 is on hold. `docs/specs/README.md` has the state of each
3. [x] Spec 001 built and merged (PR #17, 2 Dec): 96 tests, CI green, all 27 acceptance criteria met
   - Spec 002 (bids and close) built and merged (PR #24, 2 Dec): all 18 acceptance criteria met
   - Spec 005 (worker) built and merged (PR #20, 2 Dec): all 18 acceptance criteria met
   - Spec 003 (photos, documents, relay) built and merged (PR #31, 3 Dec): all 21 acceptance criteria met
   - Spec 004 (chunks and retrieval) built and merged (PR #35, 3 Dec): all 19 acceptance criteria met
   - Spec 006a (facts and badges, PR #38), 006b (document reading, PR #40) and 006c (check orchestration, PR #34) built and merged on 3 Dec: every acceptance criterion met with Bedrock, S3 and the other services mocked
   - Spec 014 (registry) built and merged (PR #21, 2 Dec): 20 of 22 acceptance criteria met. data.gov.il refuses the bulk files to our client, so the load pages through the datastore API (ADR 003); the mileage dataset, 2.5 million rows, downloaded in 101 s. AC-18 and AC-19 (a real full load and a real plate lookup under 300 ms, both on the instance) are open until the instance is released
4. [ ] Spec 011: Postgres on the instance, deploy and CD. Waits for staff's answer on the RAGFlow instance; spec 011 needs the facts in "AWS account" above written into it first
5. [ ] Day one on the instance: test data.gov.il file downloads from us-east-1, and check free disk (40 GB needed)
6. [ ] Confirm with staff which GPT model id on Bedrock is within their limit
7. [ ] Then the parallel tracks: bids, documents, registry load, price model

## On hold
- **Price range** (pricing-service, spec 007): Tomer, 2 Dec. Yad2 has no official API; waits for a source of asking prices. Nothing else depends on it

## Blocked
- Nothing. Specs 003 to 013 wait for step 2 above

## Needs Tomer
1. Two questions for staff: (a) may the RAGFlow instance be overwritten with TurboBid, and from when; (b) which GPT model id on Bedrock may be the evaluation judge, since the account has no GPT-4 (NF-19). Spec 011 waits for (a)
2. A domain name for HTTPS: Tomer will try to get one. Without it the site runs on HTTP and spec 012 (MCP) is cut
3. A Langfuse project (cloud) and its two keys, set as secrets on the instance: agreed
5. Demo documents for the real cars: vehicle licence and an insurers' claims report for each, plus any inspection report or garage invoices
6. About an hour to review the 40 evaluation questions (spec 013)
7. Review the Hebrew in `web/messages/ui/he.json` (010a, 010b and 010c merged before review, by his call)
