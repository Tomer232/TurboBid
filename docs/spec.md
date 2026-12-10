# TurboBid: used-car auction ranked by verified evidence

## 1. Business

- **Product:** an online used-car auction for Israel. A narrow slice of Yad2, the country's main used-car board, run as an auction.
- **Users:** private buyers with little car knowledge; private sellers. **Revenue:** commission on the closing price.
- **Problem:** on a listing board, owner count, mileage and history are whatever the seller types. The state vehicle registry is public, but nobody checks the seller's claims and documents against it, so an honest seller gains nothing.
- **Edge:** each listing's facts are cross-checked between the registry and the seller's documents. The result is two colour badges, one for the seller's disclosure and one for the car, and the badges decide the ranking.

## 2. Solution

**Does:** the seller types a licence plate; the system pulls the car from Ministry of Transport open data, reads the uploaded documents, cross-checks the two and publishes two badges, Seller and Car, with their reasons and sources. Listings are sorted by the badges. A chat answers buyer questions with quotes or forwards them to the seller, finds cars from a plain description, and takes a seller from a plate, typed or photographed, to a draft listing. Runs a timed auction with an optional hidden reserve.

**Does not:** detect forged documents, show annual-test defects (not published), give history for cars registered before 2017 (the registry has none), list motorcycles, trucks, taxis or buses, take payments, or verify people's identity.

## 3. User flow

| # | User | System |
|---|---|---|
| 1 | Seller creates an account (email, display name, password) and types the plate number in the form or in the chat, where a photo of the plate or the licence also works | Looks the plate up in its copy of the registry and shows the car (model, year, owners, last test mileage). Off the road, scrapped, out-of-scope class or unknown: rejected with the reason |
| 2 | Seller adds photos (required), confirms the mileage (prefilled from the registry when it has one), starting price, optional reserve, duration and documents. The model writes the title and description in Hebrew and English from the registry facts; the seller can edit them | Saves the listing, stores files in S3, emits `listing.created` |
| 3 | | Status `checking`. Worker reads each document, validates the fields, cross-checks them against the registry, computes the badges and the price range, then sets the listing `live`, or `check_failed` with a reason. A licence whose VIN differs from the registry blocks the listing. The seller is told which document would turn which badge green; a new document re-runs the checks, and a change buyers can see is emailed to everyone who bid |
| 4 | Buyer browses, or describes the car they need | Lists cars by trust rank; the assistant turns the description into filters |
| 5 | Buyer opens a listing and asks a question | Shows the auction panel, badges with reasons, price range and chat. Answers with quotes from the sources, or says "not provided" and forwards the question to the seller; the reply is published as a seller statement |
| 6 | Buyer bids | Saves the bid, emits `bid.placed`, emails the outbid bidder and the seller |
| 7 | | At the end time, closes the auction: sold if the highest bid meets the reserve; emails the winner and the seller |

**The two badges** (ADR 008). Evidence is asked for the seller's own ownership period only, at most three years.

| Badge | Evidence | Red, only from a fact | Green |
|---|---|---|---|
| Seller: did the seller show everything for their period? | Vehicle licence; insurance history (Har HaBituach); mileage evidence; service records | The licence contradicts the registry | Every required item is present |
| Car: what does the evidence show? | Registry mileage, recalls and flags; claims; service visits; pre-purchase inspection | Mileage lower than an earlier reading; total loss or theft claim; open safety recall; safety fault in an inspection | The period's claims are covered and show none, and nothing else was found |

- **Yellow:** Seller, a required item is missing; Car, something was found (a claim, a body repair, a long gap between services). **Grey**, Car only: not enough shown to judge. Missing evidence is never red.
- **Notice:** a yellow "!" beside a badge that changes no colour (ex-leasing or rental car, personal import, service recall).
- **Trust rank:** no red badge first, then the number of green badges, then sources checked, then the newest document.
- **No mileage in the registry** (never-tested cars, 30% of registry mileage rows, and cars registered before 2017): the listing still goes live. With nothing behind the typed number Seller is yellow at best; an odometer photo makes it "seller-reported" and a dated document confirms it.

## 4. Service architecture

```mermaid
flowchart LR
    UI[Web UI<br/>Next.js] --> L[listing-service]
    UI --> A[agent-service]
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
    A --> P[pricing-service]
    A --> LF([Langfuse])
    P --> S3
    W --> SNS([SNS email])
```

| Service | Responsibility | Owns |
|---|---|---|
| listing-service | Users, listings, documents, bids, questions; auction rules; registry load and plate lookup; badge rules; an MCP endpoint with two read-only tools, `search_listings` and `get_listing` | Postgres tables, S3 uploads |
| agent-service | Reads documents into fields; ingestion and retrieval; the assistant | `chunks` table, Bedrock calls |
| pricing-service | Price range for a car | Model file in S3 |
| worker | Consumes SQS: runs the checks, starts the nightly load, sends emails, closes auctions | Nothing (calls the services) |

The web UI uses the Photo Finish design in Hebrew and English: cream paper, ink text, a vermilion brand rule, lilac for the assistant, and bundled Barlow, Heebo and IBM Plex Mono fonts (docs/design/).

## 5. Requirements

| FR | |
|---|---|
| Accounts | Listing, bidding and asking need an account; browsing does not. One account sells and buys. No email verification or password reset in this proof of concept. A seller has at most 3 cars in checking or live, and one open listing per car. |
| Plate lookup | Only active private and light-commercial cars can be listed; every other outcome has its own error code |
| Extraction | Each field is stored with the text it was read from. A field that fails validation (plate, VIN, date, odometer) is stored as unverified, never corrected |
| Badges | A badge is stored with at least one reason: source, value and date. No rule can produce red from missing data |
| Q&A | Each factual sentence carries a quote that code finds word for word in the cited source; otherwise "not provided", forwarded to the seller |
| Auction | A bid must beat the highest bid and arrive before the end time, else `409`. Sold only if the highest bid meets the hidden reserve |

| NFR | |
|---|---|
| Errors | RFC 9457 `problem+json` with a stable `code` on every service |
| A dependency is down | Checks retry 3 times, then `check_failed`, retryable by the seller. Q&A returns `503` with `Retry-After`. Pricing down: published without a price range |
| Registry | Read from a local copy, never live from data.gov.il. A failed nightly load keeps yesterday's copy; listings show the data date |
| Duplicates and races | SQS handlers are idempotent; 3 failures send a message to the DLQ. Row lock on the listing: one of two equal bids wins |
| Languages | Hebrew and English everywhere: pages, emails, badge reasons, answers. Services return codes; the UI renders the text. Right to left for Hebrew |
| Latency (p95) | Plate lookup 300 ms; checks 90 s for 5 documents; Q&A 8 s; bid 500 ms |
| Cost | Two LLM calls per document; 5 agent steps per question; every call traced in Langfuse with its cost |

## 6. Data model

| Table | Key fields |
|---|---|
| `users`, `listings` | email, display_name; seller_id, plate, vin, status, mileage, starting_price, reserve_price, ends_at, rank_key, winner_id |
| `registry_*` | Nightly copy of six datasets: vehicles, mileage, ownership, recalls, model specs, list prices. Changed mileage rows are appended, so a history builds up |
| `documents` | id, listing_id, type, s3_key, issued_at |
| `facts` | listing_id, source (registry or document), field, value, source text, status |
| `badges`, `badge_reasons` | colour per badge; each reason: rule, fact, source |
| `chunks` | id, text, embedding, tsvector, kind (document, listing card, model statistics), listing_id |
| `questions`, `bids` | question, answer, answered_by (assistant or seller); bidder, amount, time |

## 7. Cloud architecture

```mermaid
flowchart TB
    GH([GitHub Actions<br/>CI on PR, CD on merge]) -->|deploy| EC2
    subgraph AWS us-east-1
        subgraph EC2[EC2, systemd units]
            UI2[web UI] --- L2[listing-service] --- A2[agent-service] --- P2[pricing-service] --- W2[worker]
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

Beyond the course: Bedrock, SQS with a DLQ, SNS, EventBridge Scheduler. No RDS (course rule): Postgres runs on the instance and is dumped to S3 nightly. No LLM keys: the EC2 instance role invokes Bedrock.

## 8. AI in the product

| # | Job | Model | In → out | Guard |
|---|---|---|---|---|
| 1 | Document reader | Claude Sonnet (vision) | whole file → facts from one fixed catalogue, each with its quote | Structured output, validated in code; private data and money are never stored; chunks are built from the facts, not the pages. Odometer photo read twice, accepted only if both agree. The exterior colour check compares gallery paint, licence colour and registry colour when evidence changes. A photo disagreement can only add a yellow Seller reason. |
| 2 | Ask about this car (LangGraph) | Embeddings, Claude Sonnet | buyer question → quoted answer or "not provided" | Tools: `get_facts`, `search_chunks`, `get_price_range`, `ask_seller`. Quote check in code |
| 3 | Find me a car (same agent) | Embeddings, Claude Sonnet | description → ranked listings | Tool `search_listings(filters, text)`: typed filters, no generated SQL; results blended with trust rank |
| 4 | Sell in chat | Claude Sonnet (vision for the photo) | the seller's words or a plate photo → typed draft fields | The model only returns typed values, each validated in code. The draft is created by the form's own route, on the seller's click |
| 5 | Evaluation judge | Claude Sonnet, Nova as backup | answer and sources → faithful or not | 20 verdicts checked by hand; each verdict records its model |

- **Models:** Claude Sonnet and Amazon Nova on Bedrock, within the staff's limit. **Badge colours are set by fixed rules in code:** the model reads documents and names the paint it sees in the photos; no model output can make a badge green or red.
- **Listing text.** One Sonnet call writes each listing's title and description in both languages from registry facts only, under fixed style rules. The output is checked in code: any number in the text must come from the facts.
- **Document types, all in Hebrew:** vehicle licence, insurers' claims report, inspection report, garage invoice; plus the odometer photo.
- **RAG, built by us.** Corpus: each listing's document chunks, one generated card per listing for cross-listing search, and per-model statistics computed from the registry (recall campaigns, median mileage by age), shown as context only. Buyers see facts and quotes, not files, and one listing's documents are never retrievable from another. Query: vector similarity fused with Postgres full-text by reciprocal rank, in SQL. The embedding model, Titan Embed v2 or Cohere Embed v4, is chosen by recall@5 on our Hebrew questions.
- **Evaluation.** Extraction: 25 real documents, exact match per field. Retrieval: 40 Hebrew questions, recall@5 for vector, full-text and fused; target ≥ 0.80. Answers: 40 answerable and 20 unanswerable questions, 3 with injected instructions; targets: pass rate ≥ 0.85, 18 of 20 refused.
- **Price range, on hold** until a source of asking prices is chosen (Yad2 has no open API); nothing else depends on it. Not an LLM: gradient-boosted quantile models (10%, 50%, 90%) on asking price divided by the importer's list price when new, from age, mileage, owners and original use. Trained on a one-time sample of public asking prices and labelled as such. No range for models outside the training data.

## 9. Test plan

- **Unit:** badge rules (every lookup outcome and colour rule, "missing data is never red"), bid and reserve rules, field validation, mileage timeline.
- **Service API and worker:** happy paths, error codes, authorisation, concurrent bids, duplicate messages, dependency failures. AWS, Bedrock and data.gov.il mocked, Postgres real.
- **Contract:** responses match `contracts/openapi/<service>.json`.
- CI runs these on every PR; CD deploys on merge. The RAG evaluation runs by hand on real Bedrock, on real Israeli cars and their documents.
