# ADR 010: the assistant answers about the car; insurance papers are for the checks only

Status: accepted, 11 Dec 2026 (Tomer decided the scope, that accident questions are answered from the data, that policies and claims reports leave the buyer's evidence section, and that it is built before 13 Dec. The allow-list of document types and the handling of stored answers are the Architect's.)

Amends ADR 009 ("full text becomes a searchable source for every document type") and requirements Q-2, Q-4 and D-12. The transcripts, the guard and the badges of ADR 008 and 009 stay.

## Context

Since ADR 009 every read document is a source for the assistant, whatever its type. In the live QA of 10 Dec and the 013b run of 11 Dec most document questions were about insurance: the insurer, the policy period, what the policy covers, the period of the claims report.

Tomer, 11 Dec: this is the wrong product. A buyer does not ask about the seller's insurance and does not need to know these files were uploaded. The seller uploads them so the system can run its checks and set the badges. The assistant is an answering machine for data about the car: its details, its condition and its treatments. It also finds cars.

The 013b run showed the cost of the wider scope: three of the ten answerable failures were the assistant confusing the two periods printed on a claims report.

## Options

1. **Keep every document as a source** and steer the questions by prompt only. The model still reads policy pages, and one retrieval hit is enough for an insurance answer.
2. **Two kinds of document, decided by type in code.** Car documents are shown to buyers and read by the assistant. Check-only documents feed the badge rules and nothing else a buyer can reach. The prompt is a second layer.
3. **Stop transcribing check-only documents.** Saves Bedrock cost, but the badge rules and a later change of mind would need the documents read again.

## Decision

Option 2.

```mermaid
flowchart LR
    subgraph CAR[Car documents]
        L[vehicle licence]
        G[garage invoice]
        I[inspection report]
        O[odometer photo]
    end
    subgraph CHECK[Check-only documents]
        P[insurance policy]
        C[claims report]
        X[other]
    end
    CAR --> R[badge rules]
    CHECK --> R
    R --> B[Seller and Car badges<br/>with their reasons]
    CAR --> E[buyer's evidence section, MCP]
    CAR --> A[assistant: facts and page text]
    B --> A
    B --> E
    CHECK -.never.-> E
    CHECK -.never.-> A
```

- **Car documents** are `vehicle_licence`, `garage_invoice`, `inspection_report` and `odometer_photo`. Every other type is check-only, `other` included: its content is unknown, so it is not shown.
- **Accident and claims questions are answered from the data**, which for a buyer is the Car and Seller badges and their reasons. They hold the claims count, the damage found and the period the evidence covers. The assistant cites the badge, never the claims report.
- **A question about the insurance itself** (the insurer, the policy, its cover, its period, its drivers) goes to the seller as `not_provided`. The seller answers it or not. A published seller reply is the seller's own statement and stays usable for later questions (Q-9).
- **The badges do not change.** A reason such as "claims history not shown for 1.7.2024 – 1.8.2026" still names what was checked. It no longer links to a document or quotes one.
- **Answers already stored** that cite a check-only document lose those sentences in one migration.

## Consequences

- Buyer-visible data is decided in one place, listing-service, as today (NF-24). agent-service gets no check-only fact and searches no check-only chunk, so the rule does not rest on the prompt.
- Check-only documents are still transcribed (ADR 009). The transcripts are unused by any buyer path until a rule reads them. Stopping that is a later cost decision.
- A buyer can no longer learn the policy period or the insurer from the assistant. That is the decision.
- 043 AC-6 (a coverage-period question answered from a transcript) no longer holds; spec 047 replaces it.
- The 013b sets hold insurance questions whose expected outcome changes to `not_provided`. The sets and the numbers in `docs/status.md` are reworked after 13 Dec; the 11 Dec results stay as the record of the old scope.
