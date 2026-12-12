![TurboBid](docs/design/turbobid-wordmark.svg)

# Know what you’re bidding on.

TurboBid is a used-car auction for Israel. Start with a licence plate, check the paperwork and ask questions in **Hebrew or English** before you place a bid. Sellers who share more of the car’s history earn better visibility.

> **Buyer** · “The ad says ‘full service history’. When was the last service?”
>
> **TurboBid** · “The latest invoice I found is from March 2025. It records an oil and filter change at 82,400 km. I couldn’t find a later service record.”
>
> *Illustrative exchange. In the auction, buyers can open the supporting quote or ask the seller to fill the gap.*

## A good seller can have a car with a history

Imagine a seller uploads a repair report after a collision. Buyers should see the repair. The seller should get credit for disclosing it. That’s why every listing has **two badges**.

| Seller disclosure | Car findings |
| --- | --- |
| **What did the seller share?** A matching licence, dashboard photo, service records and claims history show how much of the story is documented. | **What do the records show?** Buyers can inspect findings such as a mileage reversal or an open recall, with the reason and source behind each one. |

A missing record stays unknown. Buyers can see where the evidence ends, and sellers can add documents to close the gap. A badge helps you decide what to inspect next.

## From the first search to the winning bid

- **Find a car in your own words.** Try “a small automatic for the city under ₪50,000” or “רכב אוטומטי קטן לעיר עד 50,000 ש״ח”. Browse the matches and see why each car earned its place.
- **Ask about this car.** TurboBid checks quotes against the listing’s own evidence. When the records fall short, buyers can ask the seller. Their reply is labelled as a seller statement.
- **List from a plate photo.** TurboBid pulls the vehicle details from Israel’s Ministry of Transport data, drafts the listing in both languages and flags conflicting details for review.
- **Bid against the clock.** Buyers compete in a timed auction. Sellers can set a hidden reserve. The highest bid wins if it meets that reserve when the auction closes.

## Under the hood

| 4.2 million | 12–26 ms | 2.7–7.5 s |
| :---: | :---: | :---: |
| Active vehicle records in the source registry | Warm plate lookup | Buyer Q&A response |

The [1 December registry snapshot](docs/data/israel-vehicle-data.md#datasets) covers private and light commercial vehicles. Timings come from [individual live checks reported on 10 December 2026](docs/audit/2026-12-10-promised-vs-built.md). The sample was too small to establish p95 latency.

### How a listing becomes an answer

```mermaid
flowchart LR
    Web["Next.js · Hebrew & English"] --> Listing["Listing API<br/>Auctions & badge rules"]
    Registry["Ministry of Transport"] -->|Nightly sync| Listing
    Listing --> Files[("S3<br/>Uploads")]
    Listing -->|Questions| Agent["Agent API<br/>Document reading & retrieval"]
    Listing -->|Outbox relay| Queue["Amazon SQS"]
    Queue --> Worker["Worker"]
    Worker -->|Checks & auction close| Listing
    Worker -->|Read documents| Agent
    Listing --> DB[("PostgreSQL + pgvector")]
    Agent --> DB
    Agent --> AI["Amazon Bedrock"]
    classDef core fill:#f5f2e9,stroke:#be391a,color:#20201e
    class Listing,Agent,Worker core
```

**AI reads the paperwork. Code decides the badges.** The agent extracts evidence and retrieves passages for buyer questions. The listing service checks those facts against a local copy of the registry and applies the same rules to every car. A failed nightly refresh leaves the last successful copy available.

**What if two equal bids arrive together?** The listing service locks the auction row while it checks the price and closing time. One bid can win that race. The bid and its notification event are saved together, so email delivery can happen separately.

<details>
<summary>Engineering notes and API contracts</summary>

The [Listing API](contracts/openapi/listing.json) and [Agent API](contracts/openapi/agent.json) have separate OpenAPI contracts. CI checks both against the service definitions. The [Makefile](Makefile) exposes the listing processes independently.

```sh
make run        # Listing API
make run-relay  # Outbox relay
```

</details>

---

[Product spec](docs/spec.md) · [Architecture decisions](docs/adr/) · [Release notes](CHANGELOG.md)

Built for **Oz VeRuach · AI Augmented Backend Software Engineering**.
