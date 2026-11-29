# TurboBid: requirements

The full requirement set for the December build. `docs/spec.md` is the 4-page course view of this file; each `docs/specs/NNN-*.md` implements a slice of it and cites these IDs.

**Status:** draft, 29 Nov 2026. Items marked **(OQ-n)** depend on an open question in section 14. Until Tomer decides, the recommendation there is the working assumption.

**Priority:** **M** must (the demo fails without it), **S** should (build if the musts are done), **C** could (only if time is left over).

**Old IDs:** spec FR-1 → L-1, D-1 · FR-2 → L-5 · FR-3 → C-9 · FR-4 → C-12 · FR-5 → Q-2, Q-3 · FR-6 → B-2, B-3 · FR-7 → B-9.

## 1. Scope

```mermaid
flowchart LR
    S([Seller]) -->|car details, VIN, service records| L[Listing]
    L --> C{{Three checks<br/>model · identity · documents}}
    C --> BR[Brief<br/>every claim has a level and a source]
    P[Fair-price range] --> BR
    BR --> B([Buyer])
    B -->|question| QA[Listing assistant] -->|sourced answer or<br/>forward to seller| B
    B -->|bid| AU[Timed auction] -->|close| W([Winner + seller])
```

**In:** US cars; auction only; the three checks; the brief; grounded Q&A; fair-price range; read-only MCP.

**Out for this build:** payments, identity verification, document authentication, accident or ownership history, photo analysis, fixed-price sales, non-US cars, an agent that bids for a buyer, an agent that talks for the seller, MCP tools that write. The last three are the planned next steps after the course demo.

## 2. Users and access (U)

| ID | Requirement | P |
|---|---|---|
| U-1 | A visitor can browse live and closed listings, read briefs and read published Q&A without signing in | M |
| U-2 | Creating a listing, bidding and asking a question require a signed-in user **(OQ-1)** | M |
| U-3 | A user has an id, an email and a display name. One account can both sell and buy | M |
| U-4 | Only the listing's seller can edit it, add documents to it, or answer its forwarded questions | M |
| U-5 | A seller cannot bid on their own listing | M |
| U-6 | Other users see a bidder's display name only, never the email | M |

## 3. Listings (L)

| ID | Requirement | P |
|---|---|---|
| L-1 | A seller creates a draft with: VIN, make, model, year, mileage, title, description, starting price, auction duration | M |
| L-2 | The VIN is validated on input: 17 characters, allowed character set, check digit. A bad VIN is rejected with `invalid_vin` before anything is saved | M |
| L-3 | Only supported make/model/year combinations can be listed; others are rejected with `model_not_supported` and the supported list is shown **(OQ-2)** | M |
| L-4 | Duration is picked from a fixed set that includes short options for demos (10 min, 1 h, 24 h, 7 days). The clock starts when the listing goes live, not at submission | M |
| L-5 | Status: `draft` → `checking` → `live` or `check_failed` → `closed`. No other transitions. Every transition is recorded with a time and a reason | M |
| L-6 | Submitting a draft moves it to `checking` and emits `listing.created` | M |
| L-7 | `check_failed` shows the seller which check failed and why, and offers a retry. Retry returns to `checking` | M |
| L-8 | After a listing is live, car details, starting price and end time cannot change. The seller can still add documents and answer questions | M |
| L-9 | Anyone can list live listings sorted by ending soonest, and open one | M |
| L-10 | The list can be filtered by make, model, year range and current price | S |
| L-11 | A seller can attach up to 8 photos. They are displayed and never analysed **(OQ-6)** | S |
| L-12 | A seller can withdraw a listing that has no bids | C |

## 4. Documents (D)

| ID | Requirement | P |
|---|---|---|
| D-1 | Up to 10 service-record files per listing: PDF, JPG or PNG, 10 MB each, at most 5 pages per PDF | M |
| D-2 | File type is checked by content, not by extension. Wrong type or size is rejected with a specific code | M |
| D-3 | Files go to a private S3 bucket. No file is reachable by a public URL | M |
| D-4 | Each file is turned into service events: date, mileage, work done, shop name. A file that cannot be read is listed as unreadable, with no guessed content | M |
| D-5 | Extraction leaves out people's names, addresses, phone numbers and plate numbers. They are not stored in `documents.extracted` or in `chunks` | M |
| D-6 | Buyers see the extracted summary only, not the original file **(OQ-8)** | M |
| D-7 | Mileage timeline, computed in code: readings must not go down over time, and the latest reading must not exceed the listing mileage. Each violation becomes a flagged claim | M |
| D-8 | Adding a document to a live listing re-runs the document check and the brief writer only. The model and identity results are reused | M |
| D-9 | A seller can remove a document; the brief is rebuilt without it | S |

## 5. Checks and the brief (C)

| ID | Requirement | P |
|---|---|---|
| C-1 | **Identity check.** The VIN is decoded through NHTSA vPIC and compared with the seller's make, model and year | M |
| C-2 | A VIN that does not decode, or decodes to a different make, model or year, stops the listing at `check_failed` with the decoded values shown, so the seller can correct the details **(OQ-3)** | M |
| C-3 | **Model check, recalls.** All NHTSA recalls for the make, model and year: campaign number, component, summary, link | M |
| C-4 | **Model check, complaints.** The top complaint components for that model year. The counts come from SQL over chunk metadata, not from the LLM. The LLM only summarises retrieved complaints for each top component | M |
| C-5 | Every model-check claim is worded as being about the model, never about this car | M |
| C-6 | Zero results is a claim too: "no recalls found in NHTSA as of \<date\>", with the source link | M |
| C-7 | **Document check.** D-4 and D-7 | M |
| C-8 | Three claim levels, shown with distinct labels: "About this model", "About this car, verified", "From the seller's documents, not verified" | M |
| C-9 | Every claim has a level and a source: a URL, a chunk id, or a document id and page. A claim without one is rejected on write, in code | M |
| C-10 | The brief writer can only reword and order claims the checks produced. A sentence in its output that maps to no claim id is dropped | M |
| C-11 | The brief shows when it was generated and the date of the NHTSA data it used | M |
| C-12 | The brief lists what is missing. Minimum: "no service records uploaded" | M |
| C-13 | Seller nudge: a fixed list of about 6 common maintenance items checked against the documents ("no timing-belt record found"), shown to the seller with an upload prompt | S |
| C-14 | The brief carries a fixed notice of what was not checked: accident history, ownership history, document authenticity | M |
| C-15 | A seller sees check progress while the listing is in `checking`: each check as pending, running, done or failed | S |

## 6. Questions and answers (Q)

| ID | Requirement | P |
|---|---|---|
| Q-1 | A signed-in user asks a question on a live listing. One question, one answer; no conversation memory | M |
| Q-2 | The answer uses only retrieved text and the brief. Each statement cites its source | M |
| Q-3 | If nothing relevant is retrieved, the answer is "not provided", and the question is forwarded to the seller | M |
| Q-4 | The seller's reply is published on the listing, labelled as the seller's statement and not verified | M |
| Q-5 | Questions and answers are public on the listing | M |
| Q-6 | The assistant declines anything that is not about this listing or this model, and gives no buy, sell or bid advice | M |
| Q-7 | Retrieval for a listing reads only NHTSA chunks for that make, model and year, plus that listing's own document chunks. Another listing's documents can never be retrieved | M |
| Q-8 | Rate limit: 10 questions per user per listing per hour, else `429` | M |
| Q-9 | Published seller replies become retrievable for later questions, at the "seller's statement" level | S |
| Q-10 | Follow-up questions with conversation memory | C |

## 7. Bidding and auction (B)

| ID | Requirement | P |
|---|---|---|
| B-1 | Only a signed-in user who is not the seller can bid, and only on a `live` listing | M |
| B-2 | A bid must be at least the starting price, and at least the highest bid plus the minimum increment ($100). Otherwise `409 bid_too_low` with the current minimum in the body | M |
| B-3 | A bid arriving at or after `ends_at` by server time is rejected with `409 auction_closed`, even if the close job has not run yet | M |
| B-4 | Two concurrent bids: exactly one wins the row lock; the other is re-evaluated against the new highest bid | M |
| B-5 | An accepted bid emits `bid.placed` | M |
| B-6 | The listing shows the current price, bid count, time left and bid history (display name, amount, time) | M |
| B-7 | The listing page refreshes price and time left without a reload, by polling every 5 s | M |
| B-8 | The listing shows where the current price sits against the fair-price range: below, within or above | S |
| B-9 | At `ends_at` the auction closes: status `closed`, winner and final price recorded. No bids means closed with no winner | M |
| B-10 | Closing is idempotent. A duplicate or late close message changes nothing | M |
| B-11 | Anti-sniping: a bid in the last 2 minutes extends the auction by 2 minutes **(OQ-9)** | C |
| B-12 | Reserve price **(OQ-9)** | C |

## 8. Notifications (N)

| ID | Event | To | P |
|---|---|---|---|
| N-1 | Brief ready and listing live, or check failed | Seller | M |
| N-2 | Outbid | Previous highest bidder | M |
| N-3 | Question forwarded | Seller | M |
| N-4 | Seller replied | The asker | M |
| N-5 | Auction closed | Winner and seller, each given the other's email | M |

| ID | Requirement | P |
|---|---|---|
| N-6 | Every notification is stored and shown in an in-app list with an unread count **(OQ-5)** | M |
| N-7 | The same notifications are sent by email through SNS **(OQ-5)** | S |
| N-8 | A notification is sent once per event, even if its message is delivered twice | M |

## 9. Fair-price range (P)

| ID | Requirement | P |
|---|---|---|
| P-1 | Input: make, model, year, mileage. Output: low, high, point estimate, model version | M |
| P-2 | The range is a conformal interval at 80% coverage | M |
| P-3 | If the car is outside what the model was trained on (unseen make/model, year or mileage out of range), the service returns no range and a reason. It does not extrapolate | M |
| P-4 | The brief states what the range is: an estimate from US asking prices collected in \<period\>, not a valuation of this car **(OQ-7)** | M |
| P-5 | A model card in the repo: data, features, held-out MAE and MAPE, measured interval coverage, known limits | M |
| P-6 | The model file is versioned in S3 and loaded at startup. Training runs offline and is reproducible from a script | M |
| P-7 | Dataset attribution (CC BY 4.0) appears in the UI footer and the README | M |

## 10. RAG corpus and evaluation (R)

| ID | Requirement | P |
|---|---|---|
| R-1 | An ingestion script loads NHTSA complaints and recalls for the supported models, 2012 to 2022. Re-running it creates no duplicates | M |
| R-2 | One complaint per chunk, with make, model, year, component, complaint id and date. Long complaints are cut at a fixed token limit | M |
| R-3 | Embeddings: Titan Embed v2, 1024 dimensions, one model for documents and queries. The model id and dimension are stored with the corpus; changing either means re-embedding everything | M |
| R-4 | Retrieval: metadata filter first, then vector similarity mixed with Postgres full-text, top 8 | M |
| R-5 | The corpus records its NHTSA snapshot date; the brief shows it (C-11) | M |
| R-6 | A labeled set of 40 questions, including at least 10 that the sources cannot answer | M |
| R-7 | Targets: retrieval recall@5 ≥ 0.80; answer pass rate ≥ 0.85; at least 9 of the 10 unanswerable questions get "not provided". Results are recorded in Langfuse and in the repo | M |
| R-8 | Listing documents are chunked by service event and tagged with the listing id | M |

## 11. MCP server (M)

| ID | Requirement | P |
|---|---|---|
| M-1 | `search_listings(make?, model?, year_min?, year_max?, max_price?)` returns live listings with id, title, current price and end time | S |
| M-2 | `get_brief(listing_id)` returns the brief's claims with levels and sources, and the price range | S |
| M-3 | Read-only, public data only, no user context. Rate-limited per client | S |
| M-4 | Works from Claude as a remote MCP server over HTTP | S |

## 12. Web UI (W)

| ID | Page | P |
|---|---|---|
| W-1 | Browse: live listings, ending soonest first | M |
| W-2 | Listing: photos if any, brief grouped by claim level with source links, price range, bid box and history, Q&A | M |
| W-3 | Create listing: form, file upload, then check progress and result | M |
| W-4 | Seller dashboard: my listings with status, questions waiting for a reply, nudges | M |
| W-5 | Sign in, and a notifications list | M |
| W-6 | My bids: listings I bid on, and whether I am winning | S |
| W-7 | A "try a sample VIN" helper on the create form, so a reviewer can list a supported car in a minute | S |

## 13. Non-functional requirements

### Failure behaviour

| ID | Requirement | P |
|---|---|---|
| NF-1 | Every service returns errors as RFC 9457 `problem+json` with a stable `code`. The list of codes is part of each OpenAPI contract | M |
| NF-2 | Bedrock throttled or down during checks: 3 retries with backoff, then `check_failed`, visible to the seller, retryable (L-7) | M |
| NF-3 | Bedrock throttled or down during Q&A: `503` with `Retry-After`. The question is not lost; the user can resend | M |
| NF-4 | pricing-service down or slow (over 2 s): the brief is published without a price range and says so | M |
| NF-5 | NHTSA vPIC down: the identity check retries, then the listing goes to `check_failed`. No listing goes live with an unchecked VIN | M |
| NF-6 | Duplicate SQS delivery: every handler is idempotent on (listing id, check or event id) | M |
| NF-7 | A message that fails 3 times goes to a dead-letter queue. Nothing is dropped silently | M |
| NF-8 | A listing stuck in `checking` for over 5 minutes is moved to `check_failed` | S |

### Concurrency and timing

| ID | Requirement | P |
|---|---|---|
| NF-9 | Bids: row lock on the listing (B-4). Covered by a test that fires concurrent bids | M |
| NF-10 | The auction closes within 60 s of `ends_at`. Correctness does not depend on it (B-3) | M |
| NF-11 | All times are stored and compared in UTC, using server time only | M |

### Performance

| ID | Requirement | P |
|---|---|---|
| NF-12 | Brief ready within 90 s of submission (p95) for a listing with up to 5 documents. Documents are extracted in parallel | M |
| NF-13 | Q&A answer within 8 s (p95) | M |
| NF-14 | Bid accepted or rejected within 500 ms (p95) | M |
| NF-15 | Price range within 300 ms (p95) | M |
| NF-16 | Sized for a demo: 20 concurrent users, 200 listings | M |

### Cost

| ID | Requirement | P |
|---|---|---|
| NF-17 | LLM calls per brief: one per document, plus at most 4 for the model check and the brief writer. This replaces the spec's "6 per brief", which cannot hold with 10 documents | M |
| NF-18 | At most 5 agent steps per question. A max-token cap on every call | M |
| NF-19 | Haiku for every LLM job. A stronger model needs an ADR | M |
| NF-20 | Cost per brief and per question is visible in Langfuse | M |
| NF-21 | An AWS budget alert on the account | S |

### Security and privacy

| ID | Requirement | P |
|---|---|---|
| NF-22 | No secrets in the repo. No LLM keys at all; the EC2 instance role calls Bedrock, S3, SQS and SNS | M |
| NF-23 | Only the web UI, the public API and the MCP endpoint are reachable from the internet. Other service ports listen on localhost. RDS accepts connections from the EC2 security group only | M |
| NF-24 | Authorisation is checked in the service on every write (U-4, U-5), not only in the UI | M |
| NF-25 | Retrieved text (complaints, documents, seller replies) is treated as data. Instructions inside it are not followed. Covered by at least 3 injection test cases in the labeled set | M |
| NF-26 | Personal details from documents never reach a buyer (D-5, D-6), including through Q&A | M |
| NF-27 | The demo is served over HTTPS | S |
| NF-28 | Request bodies are validated by schema. Uploads are limited by size at the edge | M |

### Observability and operations

| ID | Requirement | P |
|---|---|---|
| NF-29 | Every Bedrock call is traced in Langfuse with prompt, output, latency, cost, and the listing or question id | M |
| NF-30 | JSON logs. One request id travels across HTTP calls and SQS messages | M |
| NF-31 | `/healthz` on every service | M |
| NF-32 | Database changes go through versioned migrations that run on deploy | M |
| NF-33 | CI on every PR: lint and tests per service. CD to EC2 on merge to `main`. A failed deploy leaves the previous version running | M |
| NF-34 | Tests mock Bedrock, S3, SQS, SNS and NHTSA. The RAG evaluation uses real Bedrock and runs by hand, not in CI | M |
| NF-35 | One OpenAPI contract per service in `contracts/openapi/<service>.json`, checked by contract tests | M |
| NF-36 | A documented, repeatable setup for the AWS resources | S |

### Data

| ID | Requirement | P |
|---|---|---|
| NF-37 | Real public data only: NHTSA, the Craigslist used-cars dataset. No generated listings, complaints or prices **(OQ-4)** | M |
| NF-38 | Sources and licences are listed in the README | M |

## 14. Open questions

| # | Question | Recommendation | Why |
|---|---|---|---|
| OQ-1 | How real is sign-in? | Email and display name, no password, no verification; a signed session cookie | Identity verification is out of scope, and a full auth flow costs a day that shows nothing in the demo |
| OQ-2 | A car outside the ~30 supported models? | Reject with a clear message (L-3). Fetching NHTSA data on demand for any model is a C item | The complaint corpus is pre-built; on-demand ingestion adds a slow, failure-prone step to every such listing |
| OQ-3 | VIN decodes to a different car than the seller typed? | Stop at `check_failed` and show the decoded values (C-2) | It is usually a typo, and the model check is wrong if the make, model or year is wrong |
| OQ-4 | Where do demo service records and seed listings come from, given the real-data rule? | Real invoices from cars you have access to, with personal details blacked out, on real VINs of supported models | Generated invoices break your own rule; this is the one input no public dataset provides |
| OQ-5 | Email or in-app notifications? | In-app is M, email is S | SNS email needs each recipient to confirm a subscription first, so email alone would make the demo depend on reviewers clicking a confirmation link |
| OQ-6 | Photos on listings? | Yes, displayed only (L-11, S) | A car listing with no photo looks broken, but analysing photos is out of scope |
| OQ-7 | The price data is several years old. Adjust it? | No adjustment; state the collection period on the brief (P-4) | An honest label fits the product; an inflation correction is a second model to defend |
| OQ-8 | Can buyers open the seller's original files? | No, summary only (D-6) | Invoices carry names, addresses and plates |
| OQ-9 | Reserve price and anti-sniping? | Neither in this build (C) | Both change the auction rules and the close scheduling, for little demo value |

## 15. Spec corrections this file implies

- The "6 LLM calls per brief" limit becomes NF-17.
- The spec has no users. U-1 to U-6 add a `users` table and an owner on listings, bids and questions.
- The spec has no notification store. N-6 adds a `notifications` table.
- Document reading from images and scanned PDFs was not addressed. Working assumption: Haiku reads the file directly through Bedrock; the Builder confirms this in the first document spec, with Textract as the fallback.
- The 90 s brief target is tied to 5 documents (NF-12), not 10.
