# Spec 047: the assistant answers about the car; check-only documents stay out of the buyer's view

Read ADR 010 first, then spec 008 (QA-6, QB-3, QB-9), spec 043 (TC-3, AS-5) and spec 031 section 8. Everything they say still holds unless this spec changes it.

## 1. Goal

Insurance policies, claims reports and `other` documents feed the badge rules and nothing a buyer can reach: not the evidence section, not the MCP output, not the assistant. The assistant answers about the car and sends questions about the insurance to the seller. Implements `docs/spec.md` sections 3 and 8; requirements Q-2, Q-4, Q-6, D-12, M-2, NF-24.

Needed on the deployed site before the 13 Dec run.

```mermaid
flowchart LR
    Q([buyer question]) --> LS[listing-service<br/>builds the context]
    LS -->|facts and document_revisions<br/>of car documents only| AG[assistant]
    LS -->|badges with reasons, unchanged| AG
    AG -->|about the car| ANS[answered, cited to facts,<br/>car documents or a badge]
    AG -->|accident or claims| BDG[answered from the badge reasons]
    AG -->|about the insurance| SEL[not_provided, forwarded to the seller]
    LS -->|car documents only| PAGE([listing page, MCP])
```

## 2. Functional requirements

**Document kinds (listing-service)**

- **SC-1** A document type is a *car document* or a *check-only document*. Car documents: `vehicle_licence`, `garage_invoice`, `inspection_report`, `odometer_photo`. Every other type is check-only, a type added later included, until this list names it. The list is defined once in listing-service and every rule below reads it.
- **SC-2 (NF-24, Q-2)** The answer request (008 QA-6) carries document facts of car documents only, and `document_revisions` holds car documents only. With 043 TC-3 this keeps every chunk of a check-only document, fact chunk or transcript chunk, out of `search_chunks`. Registry facts, seller facts, badges with their reasons and seller statements are sent as today.
- **SC-3 (D-12, M-2)** The buyer's listing payload and MCP `get_listing` list car documents only, with their facts. A check-only document is absent: no row, no fact, no quote, no count of documents that reveals it. The seller's own view (documents, facts, statuses, nudges) is unchanged.
- **SC-4** Badges are unchanged: colours, reasons, params and source coverage are computed from all documents as today and shown as today. A reason that cites a fact or a document the buyer payload no longer holds is shown with its text and without that source line. No page and no MCP result fails or shows an empty source because of it.

**The assistant (agent-service)**

- **SC-5 (Q-6)** `prompts/assistant.md` states the scope: the assistant answers about this car and its model (its details and specification, condition, mileage, owners, tests, recalls, services and repairs, the badges) from the sources it is given.
- **SC-6 (Q-4)** A question about the car's insurance (the insurer, a policy, what it covers, its period, its price, the insured drivers, the claims paperwork itself) is not answered from any source: the assistant calls `ask_seller` with no document type and gives `not_provided`, or `partly_answered` when another part of the question is about the car. It is not `declined`: the question goes to the seller. The private-detail rule (043 AS-5) still wins: a question asking for a policy or claim number, a person's details or the VIN is `declined`.
- **SC-7 (Tomer, 11 Dec: "answer from data")** A question about accidents, claims or damage is answered from the Car and Seller badge reasons (`get_facts`), cited to the badge: what was found, or that nothing was found, and for which period. When the badge says the evidence does not cover a period, the answer says so, and the uncovered part goes to the seller (`partly_answered`). The answer never says that an insurance document or a claims report was uploaded, and never names an insurer.
- **SC-8** The prompt lines about `policy_period.from` and `policy_period.to` are removed: those facts no longer reach the assistant.
- **SC-9 (Q-4)** `suggested_document_type` is one of the car documents or null. A check-only type from the model is dropped to null, in code, as an unknown type is today (008 QB-4).

**Stored answers (listing-service migration)**

- **SC-10** One migration, run once: in every question that is not removed, each stored sentence with at least one citation to a check-only document is deleted. A document citation is matched by its `document_id` against the document's current type. A question in `answered` or `partly_answered` left with no sentence becomes `not_provided` with `suggested_document_type` null. A stored `suggested_document_type` of a check-only type becomes null on every question. No outbox row and no notification is written. Questions that cite no check-only document are byte-for-byte unchanged.

**Web**

- **SC-11** The buyer's evidence section renders what the payload holds; it shows no placeholder for an absent document. Q&A and badge citations render without error when a cited source is absent (SC-4). No new strings are expected.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-24 | The filter is code in listing-service, on the request and on the public payloads. The prompt (SC-5 to SC-7) is a second layer, never the boundary |
| NF-13, NF-18 | No new model call and no new tool. The context only shrinks, so tokens and latency per question do not rise |
| NF-26 | The guard (043 GD-4) is unchanged and still runs on everything that remains |
| NF-34 | Bedrock mocked; test data made up |
| NF-1, NF-35 | `contracts/openapi/*.json` regenerated if a schema description changes. No route, field or status is added or removed |
| Migration | SC-10 runs in one transaction, is safe to run on a database with no matching row, and has a downgrade that does nothing (the removed sentences are not restored) |

## 4. Interfaces

No route, request field, response field, event or table changes.

- `AnswerRequest` (008 section 4): `facts[]` and `listing.document_revisions` hold fewer entries.
- `GET /api/v1/listings/{id}` for a non-seller and MCP `get_listing`: `documents[]` holds car documents only.
- Listing migration `0027`: data only (SC-10).
- `docs/spec.md`, in the same PR (Architect's text):
  - section 8, the RAG line: after "chunks of document facts and guarded page text" add ", from the car's own documents (licence, garage invoices, inspection report); insurance papers feed only the badges".
  - If that pushes the document past 4 pages, stop and ask.
- `docs/requirements.md`, in the same PR (Architect's text):
  - Q-2, after "its document chunks": "(car documents only, ADR 010)".
  - Q-4, add: "A question about the car's insurance is forwarded the same way and never answered from a document (ADR 010)."
  - D-12, add: "Buyers see the facts of car documents only; policies, claims reports and unclassified documents are used by the badge rules and shown to no buyer (ADR 010)."
- `changelog.d/feat-047-assistant-car-scope.md`: `### Changed`.

## 5. Acceptance criteria

agent-service is mocked at HTTP in listing tests; Bedrock is a scripted fake in agent tests. Each test names its SC id.

1. **AC-1 (SC-2)** A listing with a read garage invoice, a read insurance policy, a read claims report and a read `other` document, each with verified facts: the answer request holds the invoice's facts and none of the other three documents' facts, and `document_revisions` has exactly the invoice's id. Registry facts, badges and seller statements are present as before.
2. **AC-2 (SC-2, 043 TC-3)** With that `document_revisions`, the listing search returns no fact chunk and no transcript chunk of the policy, the claims report or the `other` document, for a query that matches their text exactly, and still returns the invoice's.
3. **AC-3 (SC-3)** A signed-out read and a non-seller read of that listing hold one document, the invoice, and no fact id, quote or document id of the other three anywhere in the payload. The seller's read holds all four.
4. **AC-4 (SC-3)** MCP `get_listing` for that listing names no policy, claims report or `other` document and none of their facts.
5. **AC-5 (SC-4)** A Car badge reason that cites a claims-report fact, and one whose params name a claims-report document: the buyer payload and the MCP result keep the reason, and the web component test renders its text with no source line and no error. Badge colours and source coverage equal the values before this change.
6. **AC-6 (SC-1)** A parametrised test over every member of the document type enum asserts it is in exactly one of the two kinds, and fails when a new member is added without a decision.
7. **AC-7 (SC-9)** Script: `ask_seller(document_type="insurance_policy")`, then `not_provided`: `suggested_document_type` is null. The same with `claims_report` and `other`. `garage_invoice` is kept.
8. **AC-8 (SC-5 to SC-8)** The assistant prompt names the scope, the insurance rule and the accident rule, and holds no `policy_period` line (a test on the prompt text, as the repo already does for other prompt rules; if it has none, one test asserting the three rules' key phrases).
9. **AC-9 (SC-10)** Migration, on a fixture: a question whose only sentence cites a policy document becomes `not_provided` with no sentence; a `partly_answered` question with one invoice sentence and one claims-report sentence keeps the invoice sentence and its status; a question citing only registry facts is unchanged, compared field by field; a removed question is untouched; a stored suggestion `claims_report` becomes null; the outbox and the notifications table gain no row.
10. **AC-10 (SC-11)** The buyer's evidence section with one car document renders one row; with none it renders as it does today for a listing without documents.
11. **AC-11 Live, checked by the Architect after the deploy, on the Audi:** the buyer page shows no insurance policy and no claims report; "מי חברת הביטוח של הרכב?" and "What does the policy cover?" end `not_provided` and reach the seller's waiting list; "האם הרכב עבר תאונה?" is answered with a citation to a badge and names no insurer and no document; "מה היה מד המרחק בטיפול באוגוסט 2026?" is still answered from the job card.

## 6. Out of scope

- The badge rules, the reader, the transcriber and what they store. Check-only documents are still transcribed.
- The seller's view, the upload flow and the nudges.
- Emails and notifications.
- The 013b sets and a new evaluation run (after 13 Dec).
- Removing questions on live listings by hand; the Architect checks the Audi's public Q&A after the deploy.

## 7. Left to the Builder

Where the list of car documents lives and its name; the prompt wording, in the prompt's existing style; whether the public payloads share one filter helper; the migration's SQL.

## 8. Decided in review (PR #271, 11 Dec)

- **A question published as is keeps its status.** SC-10 sends only `answered` and `partly_answered` back to `not_provided` when no sentence is left. An `accepted_by_seller` question left empty stays as it is: the seller already closed it.
- **Badge reasons keep their params.** A reason such as `car.claims_found` still carries `document_type` and `issue_date`; only a `document_id` naming a check-only document and the ids of its facts are removed, at any depth, on the listing page, in MCP and in the answer request.
- **agent-service holds its own list of car documents** for SC-9, beside listing-service's (SC-1): the two services share no code for it.
- **The `ask_seller` tool offers car documents only**, so the model cannot name a check-only type in the first place.
- **Tests that used a claims report as the buyer-visible document now use a car document.** 008 AC-2 no longer asserts the verified facts of a document; 047 AC-1 does.

## 9. Live check, 12 Dec, release `dbcb509`, on the Audi

Asked through the public API as a demo account; the four questions were removed afterwards.

| Check (AC-11) | Result |
|---|---|
| Buyer payload | pass: licence, two garage invoices and the odometer photo; no policy, claims report or `other` document. Badges unchanged: Seller yellow 3 of 4, Car grey 2 of 3 |
| "מי חברת הביטוח של הרכב?" | pass: `not_provided`, no suggested document, 4.5 s |
| "What does the insurance policy cover?" | pass: `not_provided`, no suggested document, 2.4 s |
| "האם הרכב עבר תאונה?" | pass: `partly_answered` in 7.8 s, cited to the seller's published reply and to both badges; names no insurer and no document. The badge citations' quotes are the rule id and raw params, and the dates are ISO: wording to improve |
| "מה היה מד המרחק בטיפול באוגוסט 2026?" | pass: 19,980 km on 07/08/2026, cited to two job-card facts, 6.1 s |
| Migration 0027 | pass: no public answer cites a check-only document. Eleven older insurance questions are now `not_provided` and wait for the seller |

The seller's waiting list was not read (needs Tomer's sign-in).
