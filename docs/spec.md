# TurboBid: car auction with a sourced due-diligence brief

## 1. Business

- **Product:** an online used-car auction. A narrow slice of Copart / Carvana, in the format of Cars & Bids.
- **Users:** private buyers with little car knowledge; private sellers.
- **Problem:** a listing shows only what the seller chooses to show. Recalls and known defects for a model are public but scattered, and most buyers cannot read a stack of service invoices.
- **Revenue:** commission on the closing price.

## 2. Solution

**Does:** on every upload, runs three checks and publishes a brief on the listing, with a source for each claim. Answers buyer questions from the same sources. Runs a timed auction.

**Does not:** authenticate documents, report accident or ownership history, take payments, verify identity, analyse photos, sell at a fixed price, or cover non-US cars (all data is US).

## 3. User flow

| # | User | System |
|---|---|---|
| 1 | Seller submits car details, VIN and service-record files | Saves the listing, stores files in S3, emits `listing.created` |
| 2 | | Worker runs the three checks and the price range, writes the brief, sets the listing live |
| 3 | Seller sees "no timing-belt record found" and uploads it | Re-runs the document check, updates the brief |
| 4 | Buyer opens the listing | Shows the brief: each claim with its level, its source link, and the fair-price range |
| 5 | Buyer asks a question | Answers from retrieved text, or says "not provided" and forwards it to the seller; the seller's reply is published |
| 6 | Buyer bids | Saves the bid, emits `bid.placed`, emails the outbid bidder |
| 7 | | At the end time, closes the auction and emails the winner and the seller |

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
| listing-service | Listings, documents, bids, questions; auction rules | Postgres tables, S3 uploads |
| agent-service | The four LLM jobs in section 8; retrieval | `chunks` table, Bedrock calls |
| pricing-service | Fair-price range for a car | Model file in S3 |
| worker | Consumes SQS: runs checks, sends emails, closes auctions | Nothing (calls the services) |
| mcp-server | Two read-only tools: `search_listings`, `get_brief` | Nothing |

## 5. Requirements

| FR | |
|---|---|
| FR-1 | Create a listing with a VIN and up to 10 files (PDF, JPG, PNG; 10 MB each) |
| FR-2 | Listing status: `draft` → `checking` → `live` or `check_failed` → `closed` |
| FR-3 | Every brief claim has a level and a source. A claim without a source is rejected on write |
| FR-4 | The brief lists what is missing ("no service records uploaded") |
| FR-5 | Q&A answers only from retrieved text. Nothing retrieved: "not provided", and the question goes to the seller |
| FR-6 | A bid must exceed the highest bid and arrive before the end time, else `409` |
| FR-7 | The auction closes at its end time and records the winner and final price |

| NFR | |
|---|---|
| Errors | RFC 9457 `problem+json` with a stable `code` on every service |
| Bedrock throttled or down | Checks retry 3 times with backoff, then `check_failed`, visible to the seller. Q&A returns `503` with `Retry-After` |
| Pricing down | The brief is published without a price range |
| Duplicate SQS delivery | Workers are idempotent per listing and check |
| Concurrent bids | Row lock on the listing; exactly one of two equal bids wins |
| Latency | Brief ready within 90 s of upload (p95); Q&A answer within 8 s (p95) |
| Cost | At most 6 LLM calls per brief, 5 agent steps per question, a token cap per call. Cost per request visible in Langfuse |
| Secrets | No LLM keys. The EC2 instance role invokes Bedrock |

## 6. Data model

| Table | Key fields | Relation |
|---|---|---|
| `listings` | id, vin, make, model, year, mileage, status, ends_at, final_price | |
| `documents` | id, s3_key, extracted (date, mileage, work) | many per listing |
| `briefs` | id, status, price_low, price_high | one per listing |
| `brief_claims` | id, level, text, source_url or source_chunk_id | many per brief |
| `chunks` | id, text, embedding, make, model, year, component, listing_id (null for NHTSA text) | |
| `questions` | id, text, answer, answered_by (assistant or seller) | many per listing |
| `bids` | id, bidder, amount, created_at | many per listing |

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
        SQS2[[SQS: listing.created,<br/>bid.placed, auction.close]]
        EB[EventBridge Scheduler] -->|at ends_at| SQS2
        SNS2[SNS]
        BR2[Bedrock: Claude Haiku,<br/>Titan Embed v2]
    end
    EC2 --> RDS
    EC2 --> S32
    EC2 <--> SQS2
    EC2 --> SNS2
    EC2 --> BR2
    EC2 --> LF2([Langfuse cloud])
```

Beyond the course: Bedrock, SQS, SNS, EventBridge Scheduler, RDS.

## 8. AI in the product

| # | Job | Model | In → out | Guard |
|---|---|---|---|---|
| 1 | Model check | Titan Embed v2, Haiku | make, model, year → complaint patterns and recalls | Only retrieved chunks; each claim keeps its chunk id |
| 2 | Document check | Haiku | file text → date, mileage, work done | Structured output; mileage timeline checked in code |
| 3 | Brief writer, seller nudge | Haiku | check results → brief text, list of missing items | Cannot add a claim the checks did not produce (FR-3) |
| 4 | Listing assistant (LangGraph) | Titan Embed v2, Haiku | buyer question → sourced answer or "not provided" | Tools: `search_chunks`, `get_brief`, `forward_to_seller` |

- **RAG, built by us.** Corpus: NHTSA complaints and recalls for about 30 common models, 2012 to 2022, plus each listing's documents. One complaint per chunk, with make, model, year and component. Query: filter by make, model and year, then vector similarity mixed with Postgres full-text, top 8.
- **Evaluation.** 40 labeled questions. Retrieval: recall@5. Answers: pass rate against expected facts. Both recorded in Langfuse.
- **Fair-price range.** Not an LLM. Gradient boosting on the Craigslist used-cars dataset (Zenodo, CC BY 4.0), with a conformal interval. Trained offline, served by pricing-service.
- **Tracing.** Every Bedrock call goes through Langfuse: prompt, output, latency, cost.

## 9. Test plan

| Layer | What | External dependencies |
|---|---|---|
| Unit | Bid rules, claim validation, mileage-timeline check, chunker | None |
| Service API | Each endpoint, happy path and error codes | Bedrock, S3, SQS, SNS and NHTSA mocked |
| Worker | Duplicate message, Bedrock failure and retry, pricing down | Mocked |
| Contract | Responses match `contracts/openapi/<service>.json` | None |
| RAG | Recall@5 and answer pass rate on the labeled set | Real Bedrock, run by hand, not in CI |

CI runs lint and tests per service on every PR. CD deploys to EC2 on merge to `main`.

## Cut order if time runs short

1. mcp-server 2. pricing-service 3. seller nudge. The checks, the brief and the listing assistant stay.
