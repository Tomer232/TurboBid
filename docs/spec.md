# TurboBid: used-car auction ranked by verified evidence

## 1. Business

- **Product:** an online used-car auction for Israel: a narrow slice of Yad2, the main used-car board, run as an auction.
- **Users:** private buyers with little car knowledge; private sellers. **Revenue:** commission on the closing price.
- **Problem:** on a listing board, owner count, mileage and history are whatever the seller types. Nobody checks them against the public state registry, so an honest seller gains nothing.
- **Edge:** A disclosure shield rewards sellers for sharing records. A separate badge shows what verified evidence establishes about the car. Both affect ranking.

## 2. Solution

**Does:** the seller types a plate; the system pulls the car from Ministry of Transport open data, reads the documents, cross-checks both and publishes the Seller and Car badges with their reasons and sources, which sort the listings. A chat answers buyer questions with quotes or forwards them to the seller, finds cars from a description, and takes a seller from a plate, typed or photographed, to a draft. A timed auction with an optional hidden reserve.

**Does not:** detect forged documents, show annual-test defects (not published), give registry ownership history for cars registered before 2017 (the registry has none), list motorcycles, trucks, taxis or buses, take payments, or verify people's identity.

## 3. User flow

| # | User | System |
|---|---|---|
| 1 | Visitor enters a plate in chat or photographs the plate or licence. To sell, sign in with email or Google and confirm the car | Shows the registry preview and explains any rejection. Rechecks the car after sign-in before asking for confirmation |
| 2 | Seller adds photos, mileage, price, optional reserve, duration and documents in chat. Reviews the automatic title and can edit either language | Saves incomplete terms privately after confirmation. Keeps the same ID through review. Explicit submission emits `listing.created`. Files use S3 |
| 3 | | Status `checking`. The worker reads each document, cross-checks it with the registry and sets the badges, then `live`, or `check_failed` with a reason (a licence VIN that differs from the registry blocks). The seller sees missing dates and can correct conflicting uploads |
| 4 | Buyer browses, or describes the car they need | Ranks by trust. Featured cars show both badges beside price and time. Chat filters results. The logo returns to live auctions with filters cleared. Back preserves the buyer's exploration. |
| 5 | Buyer asks about a live car | Chat stays on that car. A guest gets a private answer with sources or an explanation of what is missing. Publishing or contacting the seller requires sign-in and confirmation. The seller’s reply is labelled as their statement |
| 6 | Buyer bids | Saves the bid, emits `bid.placed`, emails the outbid bidder and the seller |
| 7 | | At the end time, closes the auction: sold if the highest bid meets the reserve; emails the winner and the seller |

**The two badges** (ADR 011, planned). Ask for claims history during current ownership, capped at three years. Verified vehicle events survive resale.

| Badge | Evidence | Red | Green |
|---|---|---|---|
| Seller disclosure | Licence and dashboard photo, routine service, claims history | Unresolved verified seller conflict | Level 1 for matched basics, 2 with either additional group, 3 with both |
| Car findings | Registry, claims, repairs, inspections and earlier verified events | Serious damage or fault, mileage reversal, total loss, theft claim or open safety recall | Basics and independent history cover the period with no adverse findings beyond notices |

- **Grey** means insufficient evidence. **Yellow** flags a finding to review. Earlier owners’ gaps never penalise the seller.
- **Service** prompts after 24 months without a record. Keep older evidence. A photo alone leaves mileage seller-reported.
- **Rank** puts red last, then compares disclosure level, distinct service visits and actual claims coverage in that order.
- **Presentation** isolates labelled simulated documents from real vehicle history and evaluation.

## 4. Service architecture

```mermaid
flowchart LR
    UI[Web UI<br/>Next.js] --> L[listing-service]
    L --> A[agent-service]
    EXT([Claude / ChatGPT]) -->|MCP| L
    L --> DB[(Postgres + pgvector)]
    L --> S3[(S3)]
    L --> Q[[SQS]]
    L --> GOV([data.gov.il<br/>registry files])
    Q --> W[worker]
    Q -.->|3 failures| DLQ[[DLQ]]
    W --> L
    W --> A
    A --> BR([Bedrock])
    A --> DB
    A -.-> P[pricing-service<br/>on hold]
    A --> LF([Langfuse])
    P -.-> S3
    W --> SNS([SNS email])
```

| Service | Responsibility | Owns |
|---|---|---|
| listing-service | Users, listings, documents, bids, questions; auction and badge rules; registry load and plate lookup; read-only MCP tools `search_listings`, `get_listing` | Postgres tables, S3 uploads |
| agent-service | Reads documents into fields; ingestion and retrieval; the assistant | `chunks` table, Bedrock calls |
| pricing-service | Price range for a car. On hold, not built: no source of asking prices yet (Yad2 has no open API) | Model file in S3 |
| worker | Consumes SQS: checks, the nightly load, emails, auction close | Nothing |

The web UI uses the Photo Finish design in Hebrew and English: cream paper, ink text, a vermilion brand rule, lilac for the assistant, and bundled Barlow, Heebo and IBM Plex Mono fonts (docs/design/).

## 5. Requirements

| FR | |
|---|---|
| Accounts | Guests browse, preview a car and ask privately. Selling, bidding, publishing a question or contacting a seller requires sign-in. Return once within ten minutes in the original language for review. No automatic submission. At most 3 cars per seller in checking or live, one open listing per car |
| Plate lookup | Only active private and light-commercial cars; every other outcome has its own error code |
| Extraction | Each field is stored with its source text; a field failing validation (plate, VIN, date, odometer) is stored unverified, never corrected |
| Badges | Set by fixed rules in code; no model output can make a badge green or red, and no rule gives red from missing data. Each is stored with at least one reason: source, value and date |
| Q&A | Each factual sentence carries a quote code finds word for word in its source; else "not provided", forwarded to the seller |
| Auction | A bid must beat the highest bid before the end time, else `409`. Sold only if it meets the hidden reserve |

| NFR | |
|---|---|
| Errors | RFC 9457 `problem+json` with a stable `code` on every service |
| A dependency is down | Checks retry 3 times, then `check_failed`, retryable by the seller. Q&A returns `503` with `Retry-After` |
| Registry | Read from a local copy, never live. A failed nightly load keeps yesterday's copy; listings show the data date |
| Duplicates and races | SQS handlers are idempotent; 3 failures send a message to the DLQ. Row lock on the listing: one of two equal bids wins |
| Languages | Hebrew (right to left) and English everywhere: pages, emails, badge reasons, answers. Services return codes; the UI renders text |
| Latency (p95) | Plate lookup 300 ms; checks 90 s for 5 documents; Q&A 8 s; bid 500 ms |
| Cost | One model call per document (the odometer photo is read twice), plus transcription at most $0.035 a page; 5 agent steps per question; every call traced in Langfuse with its cost |
| Privacy | Page text is stored as-is. One code guard masks private details and VINs in every buyer output and in what the model sees (ADR 009) |

## 6. Data model

| Table | Key fields |
|---|---|
| `users`, `listings` | email, display_name; seller_id, plate, vin, status, mileage, starting_price, reserve_price, ends_at, rank_key, winner_id |
| `user_identities`, `sign_in_challenges`, `return_intents` | Provider subject linked to one account, browser-bound nonce and one-use action with expiry |
| `seller_drafts`, `seller_draft_operations` | Owner, car, known terms, deferred steps and revision. Operation IDs protect retries for 24 hours |
| `registry_*` | Nightly copy of the vehicle, mileage, ownership, recall, model-spec and list-price datasets; changed rows are appended as history |
| `documents` | id, listing_id, type, s3_key, issued_at |
| `facts` | listing_id, source (registry, document or seller), field, value, source text, status. Registry facts copied at submission include owners, test mileage, fuel, drive technology, gearbox, engine, seats, airbags, safety systems and list price |
| `badges`, `badge_reasons`, vehicle history | Level, colour, rule, source and date. Only validated vehicle events carry forward |
| `chunks`, `document_text` | id, text, embedding, tsvector, kind (document, transcript, listing card, model statistics), listing_id; raw page text, never served |
| `questions`, `bids` | question, answer, answered_by (assistant or seller); bidder, amount, time |

## 7. Cloud architecture

Beyond the course: Bedrock, SQS with a DLQ, SNS, EventBridge Scheduler. No RDS (course rule): Postgres runs on the instance and is dumped to S3 nightly. No LLM keys: the EC2 instance role invokes Bedrock.

```mermaid
flowchart TB
    GH([GitHub Actions<br/>CI on PR, CD on merge]) -->|deploy| EC2
    subgraph AWS us-east-1
        subgraph EC2[EC2, systemd units]
            UI2[web UI] --- L2[listing-service] --- A2[agent-service] --- W2[worker]
            PG[(Postgres + pgvector<br/>localhost only)]
        end
        S32[(S3: uploads, model file,<br/>nightly database dump)]
        SQS2[[SQS + DLQ: listing.created, bid.placed,<br/>auction.close, registry.sync]]
        EB[EventBridge Scheduler] -->|at ends_at, and nightly| SQS2
        SNS2[SNS: email per user]
        BR2[Bedrock: Claude Sonnet, Nova,<br/>text embeddings]
    end
    EC2 --> S32
    EC2 <--> SQS2
    EC2 --> SNS2
    EC2 --> BR2
    EC2 --> LF2([Langfuse cloud])
    EC2 -->|nightly files| GOV2([data.gov.il])
```


## 8. AI in the product

| # | Job | Model | In → out | Guard |
|---|---|---|---|---|
| 1 | Document reader | Sonnet (vision) | file → catalogue facts with quotes, then a transcript | Structured output validated in code; no private data or money in facts. Odometer photo read twice, kept only if both agree. Photo colour discrepancies prompt private review |
| 2 | Ask about this car (LangGraph) | Sonnet, embeddings | question → quoted answer or "not provided" | Tools: `get_facts`, `search_chunks`, `ask_seller`. Quote check and private-data guard in code |
| 3 | Find me a car | Sonnet, embeddings | description → ranked listings | Cache parsed filters and query vectors. Check sports models and trims against registry data before ranking live matches by relevance and trust |
| 4 | Sell in chat | Sonnet (vision) | words or plate photo → draft fields | Code validates values. The signed-in seller confirms the car to start or resume a private draft |
| 5 | Evaluation judge | Sonnet, Nova backup | answer, sources → faithful? | 20 verdicts checked by hand; each records its model |

- **Listing text.** Code builds both titles from registry facts. The model can draft descriptions independently. Code checks the numbers.
- **Documents, all in Hebrew:** any file is read and labelled (licence, claims report, policy, inspection, garage invoice, odometer photo, other); the label does not limit which facts it yields.
- **RAG, built by us.** Per listing: chunks of document facts and guarded page text from the car's own documents (licence, garage invoices, inspection report), and one card for cross-listing search; per-model registry statistics as context only. Insurance papers feed only the badges. One listing's documents are never retrievable from another. Vector similarity fused with Postgres full-text by reciprocal rank, in SQL; Titan Embed v2 or Cohere Embed v4, chosen by recall@5 on our Hebrew questions.
- **Evaluation.** 25 real documents, field exact match; 40 Hebrew retrieval questions, recall@5 ≥ 0.80, reported for vector, full-text and fused; 40 answerable and 20 unanswerable questions (3 injected): pass rate ≥ 0.85, 18 of 20 refused.

## 9. Test plan

- **Sign-in** · Test Google with local signing keys and email against Postgres. Check concurrent registration, explicit linking, expiry, account switches and a changed bid minimum in both languages. Verify real Google return on iOS and Android separately.
- **Unit:** badge rules (every lookup outcome and colour rule, "missing data is never red"), bid and reserve rules, field validation, mileage timeline.
- **Service API and worker:** happy paths, error codes, authorisation, concurrent bids, duplicate messages, dependency failures; AWS, Bedrock and data.gov.il mocked, Postgres real. **Contract:** responses match `contracts/openapi/<service>.json`.
- CI runs all of these on every PR; CD deploys on merge. The RAG evaluation runs by hand on real Bedrock.
