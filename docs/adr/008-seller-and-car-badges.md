# ADR 008: two badges, a fact catalogue, and nothing private stored

Status: accepted, 9 Dec 2026 (Tomer decided the two badges, the ownership window, the privacy rule and the notice level; the rule table, the catalogue and the wording are the Architect's and are marked where Tomer has not yet seen the detail)

## Context

Until 9 Dec the checks were designed from a field table, with no real document. On 9 Dec Tomer supplied fifteen real documents for two real cars: insurance policy schedules and compulsory certificates from three insurers, driver-record letters, six dealer job cards, a single-insurer history report and the official Har HaBituach insurance history. Reading them against the built system showed four problems.

1. **Most real documents fall into `other`.** The model picks one of seven document types and fills that type's fixed fields (D-4, D-5). A policy schedule, a compulsory certificate and a job card fit none of them, so each would yield one summary paragraph and no facts.
2. **Private data reaches the assistant.** Only the owner's name, ID number, address and phone number are removed from chunk text (D-13). The real pages also carry premiums, discounts, card digits and expiry, bank approval codes, birth dates, an email address and a second driver's ID number. All of it would be stored as chunks and could be quoted to a buyer.
3. **The text layer cannot be trusted.** A PDF with a text layer is read from that text and the model never sees the file (D-8). One real certificate has a text layer of mojibake; the official report has a vendor's evaluation stamp as its first lines; some pages carry information only as a picture.
4. **One colour mixes two questions.** "The seller gave no claims report" and "the car had a claim" are both yellow on History. A seller who shows everything about a car with a past is indistinguishable from a seller who shows nothing.

Tomer's rules, stated on 9 Dec:

- Sellers upload whatever they have. The system extracts, keeps only what is useful about the car, and scores by rules we decide.
- Nothing private is published: no personal details, no money.
- A seller cannot vouch for a period they did not own the car. Evidence is asked for the seller's own period only.
- Two badges: one for the seller's disclosure, one for the car.

## Options

1. **Keep the seven types and add more.** Each new document kind needs a new type, schema and rule. The privacy gap stays, because raw page text is still stored.
2. **Let the model extract everything and label each item useful, irrelevant or private.** Privacy then depends on a model's judgement on every read, and the reader is already not repeatable on one real file.
3. **An allowlist.** The model may only write facts from a fixed catalogue of kinds about the car. Any document can yield any kind. Nothing outside the catalogue is stored, and code scrubs what is.

## Decision

Option 3, with the two badges.

```mermaid
flowchart LR
    F[file, any kind] -->|whole file| X[model: catalogue facts only,<br/>each with quote and page]
    X --> V[code: validate, scrub]
    V --> FA[(facts)]
    F -.->|page text is never stored| N((dropped))
    REG[(registry)] --> FA
    FA --> RU[rules, pure code]
    RU --> SB[Seller badge]
    RU --> CB[Car badge]
    FA --> CH[clean text chunks] --> AS[assistant]
```

### 1. The model always receives the file

Every PDF and image is sent to the model as the file. D-8 is withdrawn. The quote check (D-6) compares each quote with the PDF's own text layer when that layer is readable, and with the model's transcript otherwise.

### 2. The fact catalogue

The document type stays as a label for display and nudges. It no longer decides which facts may be read.

| Kind | Facts | Typical source |
|---|---|---|
| Identity | plate, chassis number (may be partial), make, model, year, colour, ownership date, validity date, tyres | licence, any insurance document, job card |
| Claims period | insurer, period from and to, number of claims, how the number is backed; per claim: date, type (partial, theft, total loss), loss-of-value rate | Har HaBituach report, insurer's report, renewal schedule |
| Use | private or commercial use, ownership type | compulsory certificate, policy schedule |
| Mileage reading | value, date | job card, invoice, inspection, odometer photo |
| Service visit | date, odometer, garage name and licence number, what was asked or done, kind (routine, repair, body repair) | job card, invoice, service book |
| Inspection | as today (006 overview, section 3) | pre-purchase inspection |
| Equipment | safety systems, anti-theft devices | certificate, policy schedule |
| Car note | one sentence about the car's equipment, condition or history that fits no other kind | anything |

Never stored, from any document: people's names, ID numbers, addresses, phone numbers, emails, birth dates, driver records, every amount of money, payment details, policy terms, statements about the future (for example expected yearly mileage), and damage diagrams drawn on job cards.

A service visit's kind is judged from the description of the work, never from a category code or heading: one real card files a noisy window under "body and panel work".

### 3. Privacy by construction

> Superseded by ADR 009 (10 Dec 2026): page text is now stored as a transcript and guarded at every output. The scrub of facts below still holds.

- Page text and transcripts are used inside the reading request and are not stored.
- The chunks the assistant retrieves are built from a document's stored facts, not from its pages.
- Code scrubs every stored value and quote for ID numbers, phone numbers, emails and money amounts. The allowlist is the main defence; the scrub is the second.
- A quote is the shortest span that contains its value.

D-13 and NF-26 now cover all of the above, not four owner fields.

### 4. Source order

When two sources disagree on a fact, the higher one is used and the lower one is not flagged as a mismatch unless a rule says so:

1. the registry;
2. official reports (Har HaBituach, the vehicle licence);
3. dealer and garage documents;
4. insurer schedules and certificates;
5. the seller's own statement.

Specification facts (seats, engine size, equipment) are the registry's. Documents only add what the registry lacks. A partial chassis number matches when it is the ending of the registry's.

### 5. The ownership window

Evidence is asked for one period, the same for claims and for services:

- it starts at the later of the seller's ownership start and three years before today (Har HaBituach reports three years);
- the ownership start is the registry's `last_owner_since`; without it, the licence's ownership date; without either, three years before today;
- it ends 30 days before today, so a claims report up to 30 days old still covers it (replaces C-17 for claims);
- a report covers a period only up to its own issue date;
- gaps of up to 31 days are ignored.

Claims evidence, by strength:

| Evidence | Counts toward the window |
|---|---|
| Har HaBituach report, or an insurer's claims or no-claims report | yes |
| A renewal schedule's claims table | only years marked as the insurer's own record or a previous insurer's letter, and only with an explicit number |
| A seller's declaration, "not yet verified", or a blank | no |
| A policy schedule or compulsory certificate | no: it is printed on the first day of its period |

C-18 stays: a photo or scan of a claims report does not complete the window.

### 6. The two badges

The Identity, History and Condition badges are replaced by two. Hebrew labels are a first draft for Tomer's review.

| | Seller badge: disclosure (שקיפות) | Car badge (הרכב) |
|---|---|---|
| Question | Did the seller show everything asked for their own period? | Did the car pass, on what was shown? |
| Green | every required item is present | the window's claims are covered with none, and nothing yellow or red fires |
| Yellow | a required item is missing; the reasons name each | something was found |
| Red | the licence contradicts the registry | a serious finding |
| Grey | not used | the window's claims are not fully covered and nothing was found: not enough shown to judge |

A new level, **notice**: a reason that changes no colour and shows as a small yellow "!" beside the badge, with its text on hover or tap.

Seller badge, required items:

| Item | Present when |
|---|---|
| Vehicle licence | a read licence whose plate, chassis number, model and validity date match the registry. Year is not part of the match: a licence prints no model year (amended by spec 045 LQ-7) |
| Claims | the ownership window is covered (section 5) |
| Mileage | the registry has a reading, or a dated document reading or verified odometer photo fits the timeline (019, 022) |
| Service records | at least one service visit in the window. Not required when the window is shorter than 15 months |

A pre-purchase inspection is an optional extra: it raises coverage and is never required.

Where every existing rule goes:

| Existing rule | Now | Level |
|---|---|---|
| `identity.colour_mismatch`, `identity.ownership_date_mismatch` | Seller and Car | red on both |
| `identity.no_licence` | Seller | yellow, missing item |
| `identity.photo_colour_mismatch` (ADR 007) | Seller | yellow |
| `identity.personal_import`, `identity.mismatch_explained` | Car | notice |
| `identity.licence_matches` | Seller | item present |
| `history.mileage_rollback`, `history.total_loss_or_theft`, `history.safety_recall_open` | Car | red |
| `history.partial_claims`, `history.structure_or_lpg` | Car | yellow |
| `history.commercial_origin` | Car | notice |
| `history.owner_is_business` | removed | a plain fact on the page |
| `history.no_claims_report`, `history.document_expired` | Seller | yellow, claims item missing |
| `history.mileage_unverified` | Seller | yellow, mileage item missing |
| `history.clean` | Car | green, by the definition above |
| `history.service_recall_open` | Car | notice |
| `history.nothing_to_judge` | Car | grey, by the definition above |
| `condition.safety_fault` | Car | red |
| `condition.minor_findings`, `condition.inspection_mismatch` | Car | yellow |
| `condition.inspection_expired`, `condition.station_not_licensed` | Seller | notice; the inspection does not count |
| `condition.invoices_only`, `condition.no_evidence` | removed | |
| `condition.inspection_ok` | Seller | optional item present |

New rules:

| Rule | Badge | Level | Fires when |
|---|---|---|---|
| Body repair | Car | yellow | a service visit of kind body repair |
| Service overdue | Car | yellow | at least one service visit exists and the window holds a stretch of more than 15 months with no routine one |
| No service records | Seller | yellow | the window is 15 months or longer and holds no service visit |

C-6 holds for both badges: red needs a fact, missing evidence never gives red. C-10 holds: the rules stay pure code. The model's readings (a claim count, a service visit's kind) are facts with a quote, validated in code like every other.

The trust rank (C-16) keeps its order: no red badge first, then more green badges, then higher coverage, then the newest document date.

## Consequences

- A seller of a second-hand car, or of a new car owned for three months, can reach green on both badges with one Har HaBituach report, a licence and, where due, a service record.
- A green Car badge says "no claims in the current owner's period, at most three years". The reason line states the period. Earlier owners are not covered, and the fixed notice of what is not checked (C-14) says so.
- A seller who uploads an accident repair stays green on Seller and turns yellow on Car.
- A question about anything outside the catalogue gets "not in the documents" and goes to the seller (008, 031). The assistant can no longer quote a page.
- A blank in a renewal's claims table counts for nothing, so some honest sellers need the Har HaBituach report to reach green. Accepted: reading a blank as zero is how a false "no claims" gets on a listing.
- Costs on garage documents are not stored. Showing them with the seller's consent is left for later.
- Reading every file as a file costs more tokens per document than reading text. Measured cost goes in the reader spec after the first real run.
- Requirements that change: D-4, D-5, D-8, D-13, C-3, C-4, C-5, C-12, C-13, C-16, C-17, NF-26. `docs/requirements.md` and `docs/spec.md` are updated with the specs that implement this ADR.
- Every surface that names three badges changes: the listing page and cards, the search filter by badge colour (015), the listing card text (R-5), the emails, the MCP output and the evaluation cases.
- Existing documents are migrated, not only re-scored: every stored page-derived chunk is deleted, each document is read again under the catalogue, and its facts and chunks are rebuilt. Re-evaluating the badges alone would leave the old page text searchable. Until a document has been read again it contributes no chunk. Then every listing is evaluated once; a listing with no documents becomes Seller yellow, Car grey.

## Not yet seen by Tomer in this detail

- Partly covered claims give a grey Car badge, not green.
- A photo colour that disagrees with the papers counts against the Seller badge.
- A structural-change or LPG flag stays yellow on Car.
- The same three-year window is used for service records as for claims.
