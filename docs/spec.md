# TurboBid: car auction with a sourced due-diligence brief

## 1. Business

- **Product:** an online used-car auction. A narrow slice of Copart / Carvana.
- **Users:** private buyers with little car knowledge; private sellers.
- **Problem:** a listing shows only what the seller chooses to show. Recalls and known defects for a model are public but scattered, and most buyers cannot read a stack of service invoices.
- **Revenue:** commission on the closing price.

## 2. Solution

**Does:** on every upload, runs three checks and publishes a brief on the listing, with a source for each claim. Answers buyer questions from the same sources. Runs a timed auction with an optional hidden reserve.

**Does not:** authenticate documents, report accident or ownership history, take payments, verify identity, analyse photos, sell at a fixed price, or cover non-US cars (all data is US).

## 3. User flow

| # | User | System |
|---|---|---|
| 1 | Seller signs in (email and password) and submits car details, VIN, up to 10 service-record files, starting price, optional reserve | Saves the listing, stores files in S3, emits `listing.created` |
| 2 | | Status `checking`. Worker runs the three checks and the price range (fetching NHTSA data first if the model year is new), writes the brief, sets the listing `live`, or `check_failed` with a reason |
| 3 | Seller fixes what a check reports | A VIN mismatch blocks the listing until corrected; a new document re-runs the document check |
| 4 | Buyer opens the listing | Shows the brief: each claim with its level and source link, the fair-price range, "reserve met / not met" |
| 5 | Buyer asks a question | Answers from retrieved text, or says "not provided" and forwards it to the seller; the seller's reply is published |
| 6 | Buyer bids | Saves the bid, emits `bid.placed`, emails the outbid bidder |
| 7 | | At the end time, closes the auction: sold if the highest bid meets the reserve; emails the winner and the seller |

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
| agent-service | The four LLM jobs in section 8; ingestion and retrieval | `chunks` table, Bedrock calls |
| pricing-service | Fair-price range for a car | Model file in S3 |
| worker | Consumes SQS: runs checks, fetches NHTSA data, sends emails, closes auctions | Nothing (calls the services) |
| mcp-server | Two read-only tools: `search_listings`, `get_brief` | Nothing |

## 5. Requirements

The must-haves; the full set, with priorities and the cut order, is in `requirements.md`.

| FR | |
|---|---|
| L-3, R-9 | Any car whose VIN decodes can be listed; NHTSA data for a new model year is fetched during the checks |
| C-2 | A VIN that decodes to a different make, model or year blocks the listing |
| C-9 | A brief claim without a level and a source is rejected on write |
| Q-2, Q-3 | Q&A answers only from retrieved text; otherwise "not provided", forwarded to the seller |
| B-2, B-3 | A bid must beat the highest bid and arrive before the end time, else `409` |
| B-9, B-12 | The auction closes at its end time; sold only if the highest bid meets the hidden reserve |

| NFR | |
|---|---|
| Errors | RFC 9457 `problem+json` with a stable `code` on every service |
| A dependency is down | Checks retry 3 times, then `check_failed`, visible to the seller and retryable. Q&A returns `503` with `Retry-After`. Pricing down: the brief is published without a price range |
| Duplicate SQS delivery | Handlers are idempotent; a message that fails 3 times goes to the DLQ |
| Concurrent bids | Row lock on the listing; exactly one of two equal bids wins |
| Latency (p95) | Brief in 90 s (5 min for the first listing of a new model year); Q&A 8 s; bid 500 ms |
| Cost | One LLM call per document plus at most 4 per brief; 5 agent steps per question; every Bedrock call traced in Langfuse with its cost |

## 6. Data model

| Table | Key fields |
|---|---|
| `users` | id, email, display_name, password_hash |
| `listings` | id, seller_id, vin, make, model, year, mileage, status, starting_price, reserve_price, ends_at, winner_id, final_price |
| `documents` | id, listing_id, s3_key, extracted (date, mileage, work) |
| `briefs`, `brief_claims` | one brief per listing; each claim: level, text, source (URL, NHTSA record or document) |
| `chunks` | id, text, embedding, make, model, year, component, listing_id (null for NHTSA text) |
| `questions`, `bids` | per listing: question, answer, answered_by (assistant or seller); bidder, amount, time |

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

Beyond the course: Bedrock, SQS with a DLQ, SNS, EventBridge Scheduler, RDS. No LLM keys: the EC2 instance role invokes Bedrock.

## 8. AI in the product

| # | Job | Model | In → out | Guard |
|---|---|---|---|---|
| 1 | Model check | Titan Embed v2, Haiku | make, model, year → complaint patterns and recalls | Counts from SQL; only retrieved chunks; each claim keeps its chunk id |
| 2 | Document check | Haiku | invoice file (PDF or photo) → date, mileage, work done | Structured output; mileage timeline checked in code |
| 3 | Brief writer, seller nudge | Haiku | check results → brief text, list of missing items | Cannot add a claim the checks did not produce (C-9, C-10) |
| 4 | Listing assistant (LangGraph) | Titan Embed v2, Haiku | buyer question → sourced answer or "not provided" | Tools: `search_chunks`, `get_brief`, `forward_to_seller` |

- **RAG, built by us.** Corpus: NHTSA complaints and recalls, pre-loaded for about 30 common models and fetched on demand for any other, plus each listing's documents. Query: filter by make, model, year and listing, then vector similarity fused with Postgres full-text, top 8. One listing's documents are never retrievable from another.
- **Evaluation.** 40 labeled questions: 10 unanswerable, 3 carrying injected instructions. Targets: recall@5 ≥ 0.80, answer pass rate ≥ 0.85, 9 of 10 unanswerable refused.
- **Fair-price range.** Not an LLM: gradient-boosted quantile models on the Craigslist used-cars dataset, conformally corrected to 80% coverage. No range for cars outside the training data.

## 9. Test plan

- **Unit:** bid and reserve rules, claim validation, mileage timeline, VIN validation.
- **Service API and worker:** happy paths, error codes, authorisation, concurrent bids, duplicate messages, dependency failures. AWS and NHTSA mocked, Postgres real.
- **Contract:** responses match `contracts/openapi/<service>.json`.
- CI runs these on every PR; CD deploys on merge. The RAG evaluation runs by hand on real Bedrock.
