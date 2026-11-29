# TurboBid: car auction with a sourced due-diligence brief

Full requirement set with IDs and priorities: [`requirements.md`](requirements.md). This file is the short view.

## 1. Business

- **Product:** an online used-car auction. A narrow slice of Copart / Carvana, in the format of Cars & Bids.
- **Users:** private buyers with little car knowledge; private sellers.
- **Problem:** a listing shows only what the seller chooses to show. Recalls and known defects for a model are public but scattered, and most buyers cannot read a stack of service invoices.
- **Revenue:** commission on the closing price.

## 2. Solution

**Does:** on every upload, runs three checks and publishes a brief on the listing, with a source for each claim. Answers buyer questions from the same sources. Runs a timed auction with an optional hidden reserve.

**Does not:** authenticate documents, report accident or ownership history, take payments, verify identity, analyse photos, sell at a fixed price, or cover non-US cars (all data is US).

## 3. User flow

| # | User | System |
|---|---|---|
| 1 | Seller signs in and submits car details, VIN, service-record files, starting price, optional reserve | Saves the listing, stores files in S3, emits `listing.created` |
| 2 | | Worker runs the three checks and the price range, writes the brief, sets the listing live. If the model year is new to the corpus, it first fetches that model year from NHTSA |
| 3 | Seller typed the wrong year | Identity check fails; the listing stops at `check_failed` with the decoded VIN values; the seller corrects and retries |
| 4 | Seller sees "no timing-belt record found" and uploads it | Re-runs the document check, updates the brief |
| 5 | Buyer opens the listing | Shows the brief: each claim with its level and source link, the fair-price range, "reserve met / not met" |
| 6 | Buyer asks a question | Answers from retrieved text, or says "not provided" and forwards it to the seller; the seller's reply is published |
| 7 | Buyer bids | Saves the bid, emits `bid.placed`, emails the outbid bidder |
| 8 | | At the end time, closes the auction. Sold if the highest bid meets the reserve; emails the winner and the seller |

**The three checks**

| Check | Source | Claim level shown on the brief |
|---|---|---|
| Model | NHTSA recalls and owner complaints (RAG) | "About this model" |
| Identity | VIN decode compared with the seller's details | "About this car, verified" |
| Document | Seller's service records: dates, mileage, work done; mileage timeline compared with the listing | "From the seller's documents, not verified" |

## 4. Service architecture

```mermaid
flowchart LR
    UI[Web UI<br/>Next.js] --> L[listing-service]
    UI --> A[agent-service]
    EXT([Claude / ChatGPT]) --> M[mcp-server] --> L
    L --> DB[(Postgres + pgvector)]
    L --> S3[(S3)]
    L --> Q[[SQS]]
    Q --> W[worker]
    Q -.->|3 failures| DLQ[[DLQ]]
    W --> A
    W --> NH([NHTSA APIs])
    A --> BR([Bedrock])
    A --> DB
    A --> P[pricing-service]
    A --> LF([Langfuse])
    P --> S3
    W --> SNS([SNS email])
```

| Service | Responsibility | Owns |
|---|---|---|
| listing-service | Users and sessions, listings, documents, bids, questions; auction rules | Postgres tables, S3 uploads |
| agent-service | The four LLM jobs in section 8; ingestion and retrieval | `chunks` and `corpus_model_years` tables, Bedrock calls |
| pricing-service | Fair-price range for a car | Model file in S3 |
| worker | Consumes SQS: runs checks, fetches NHTSA data, sends emails, closes auctions | Nothing (calls the services) |
| mcp-server | Two read-only tools: `search_listings`, `get_brief` | Nothing |

## 5. Requirements

The must-haves that shape the design. IDs refer to `requirements.md`.

| FR | |
|---|---|
| U-2, U-7 | Listing, bidding and asking need a signed-in user: email, display name, password (hashed), session cookie |
| L-1, D-1 | Create a listing with a VIN and up to 10 files (PDF, JPG, PNG; 10 MB each) |
| L-3, R-9 | Any car whose VIN decodes can be listed; missing NHTSA data for its model year is fetched during the checks |
| L-5 | Listing status: `draft` → `checking` → `live` or `check_failed` → `closed` |
| C-2 | A VIN that decodes to a different make, model or year blocks the listing until corrected |
| C-4 | Complaint counts come from SQL; the LLM only summarises retrieved complaints |
| C-9 | Every brief claim has a level and a source. A claim without a source is rejected on write |
| C-12 | The brief lists what is missing ("no service records uploaded") |
| Q-2, Q-3 | Q&A answers only from retrieved text. Nothing retrieved: "not provided", and the question goes to the seller |
| Q-7 | Retrieval for a listing can never return another listing's documents |
| B-2, B-3 | A bid must beat the highest bid by the increment and arrive before the end time, else `409` |
| B-9, B-12 | The auction closes at its end time. Highest bid at or above the hidden reserve: sold. Otherwise closed with no winner |

| NFR | |
|---|---|
| Errors | RFC 9457 `problem+json` with a stable `code` on every service |
| Bedrock throttled or down | Checks retry 3 times with backoff, then `check_failed`, visible to the seller and retryable. Q&A returns `503` with `Retry-After` |
| NHTSA down | Checks retry, then `check_failed`. No listing goes live without its identity and model checks |
| Pricing down | The brief is published without a price range |
| Duplicate SQS delivery | Handlers are idempotent per listing and check; a message that fails 3 times goes to the DLQ |
| Concurrent bids | Row lock on the listing; exactly one of two equal bids wins |
| Latency (p95) | Brief in 90 s for a known model year, up to 5 min for the first listing of a new one; Q&A 8 s; bid 500 ms |
| Cost | One LLM call per document plus at most 4 per brief; 5 agent steps per question; a token cap per call. Cost per request visible in Langfuse |
| Prompt injection | Retrieved text is data; instructions inside it are not followed. Tested |
| Secrets | No LLM keys. The EC2 instance role invokes Bedrock |

## 6. Data model

| Table | Key fields | Relation |
|---|---|---|
| `users` | id, email, display_name, password_hash | |
| `listings` | id, seller_id, vin, make, model, year, mileage, status, starting_price, reserve_price, ends_at, winner_id, final_price | many per user |
| `documents` | id, s3_key, extracted (date, mileage, work) | many per listing |
| `briefs` | id, status, price_low, price_high, generated_at | one per listing |
| `brief_claims` | id, level, text, source_url or source_chunk_id or document_id | many per brief |
| `chunks` | id, text, embedding, make, model, year, component, listing_id (null for NHTSA text) | |
| `corpus_model_years` | make, model, year, status, fetched_at | one per ingested model year |
| `questions` | id, asker_id, text, answer, answered_by (assistant or seller) | many per listing |
| `bids` | id, bidder_id, amount, created_at | many per listing |

## 7. Cloud architecture

```mermaid
flowchart TB
    GH([GitHub Actions<br/>CI on PR, CD on merge]) -->|deploy| EC2
    subgraph AWS us-east-1
        subgraph EC2[EC2, systemd units]
            UI2[web UI] --- L2[listing-service] --- A2[agent-service] --- P2[pricing-service] --- W2[worker] --- M2[mcp-server]
        end
        RDS[(RDS Postgres<br/>pgvector)]
        S32[(S3: uploads, model file)]
        SQS2[[SQS + DLQ: listing.created,<br/>bid.placed, auction.close]]
        EB[EventBridge Scheduler] -->|at ends_at| SQS2
        SNS2[SNS: email per user]
        BR2[Bedrock: Claude Haiku,<br/>Titan Embed v2]
    end
    EC2 --> RDS
    EC2 --> S32
    EC2 <--> SQS2
    EC2 --> SNS2
    EC2 --> BR2
    EC2 --> LF2([Langfuse cloud])
```

Beyond the course: Bedrock, SQS with a DLQ, SNS, EventBridge Scheduler, RDS.

## 8. AI in the product

| # | Job | Model | In → out | Guard |
|---|---|---|---|---|
| 1 | Model check | Titan Embed v2, Haiku | make, model, year → complaint patterns and recalls | Counts from SQL; only retrieved chunks; each claim keeps its chunk id |
| 2 | Document check | Haiku | invoice file (PDF or photo) → date, mileage, work done | Structured output; mileage timeline checked in code |
| 3 | Brief writer, seller nudge | Haiku | check results → brief text, list of missing items | Cannot add a claim the checks did not produce (C-9, C-10) |
| 4 | Listing assistant (LangGraph) | Titan Embed v2, Haiku | buyer question → sourced answer or "not provided" | Tools: `search_chunks`, `get_brief`, `forward_to_seller` |

- **RAG, built by us.** Corpus: NHTSA complaints and recalls, pre-loaded for about 30 common models (2012 to 2022) and fetched on demand for any other model year, plus each listing's documents. One complaint per chunk, with make, model, year and component. Query: filter by make, model and year, then vector similarity mixed with Postgres full-text, top 8.
- **Evaluation.** 40 labeled questions, 10 of them unanswerable from the sources, 3 carrying injected instructions. Targets: recall@5 ≥ 0.80, answer pass rate ≥ 0.85, 9 of 10 unanswerable questions refused. Recorded in Langfuse.
- **Fair-price range.** Not an LLM. Gradient boosting on the Craigslist used-cars dataset (Zenodo, CC BY 4.0), with an 80% conformal interval. No range for cars outside the training data. Trained offline, served by pricing-service, documented in a model card.
- **Tracing.** Every Bedrock call goes through Langfuse: prompt, output, latency, cost.

## 9. Test plan

| Layer | What | External dependencies |
|---|---|---|
| Unit | Bid and reserve rules, claim validation, mileage-timeline check, VIN validation, chunker | None |
| Service API | Each endpoint: happy path, error codes, authorisation | Bedrock, S3, SQS, SNS and NHTSA mocked |
| Concurrency | Simultaneous bids on one listing; two listings of the same new model year | Real Postgres in CI |
| Worker | Duplicate message, Bedrock failure and retry, NHTSA down, pricing down | Mocked |
| Contract | Responses match `contracts/openapi/<service>.json` | None |
| RAG | The evaluation in section 8 | Real Bedrock, run by hand, not in CI |

CI runs lint and tests per service on every PR. CD deploys to EC2 on merge to `main`.

## Cut order if time runs short

First every should and could item in `requirements.md`. Then: 1. mcp-server 2. pricing-service. The checks, the brief, the listing assistant and the auction stay.
