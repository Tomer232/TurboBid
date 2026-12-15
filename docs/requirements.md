# TurboBid: requirements

The full requirement set for the December build. `docs/spec.md` is the 4-page course view of this file; each `docs/specs/NNN-*.md` implements a slice of it and cites these IDs.

**Status:** version 3, 2 Dec 2026; sell in chat and the two seller rules added 8 Dec (ADR 006, spec 024); two badges 9 Dec (ADR 008, spec 037); registry answer facts (specs 030, 032, 036), owner-count filter (spec 038) and find-flow wording aligned with the build on 10 Dec. Matches the spec the course staff approved on 2 Dec 2026. Section 17 records the decisions; section 18 maps every ID from the 29 Nov version to this one. [ADR 011](adr/011-disclosure-and-vehicle-history.md) records the 12 Dec badge revision awaiting implementation.

**What this build is for:** a demo that gets Tomer hired by the companies watching it. Requirements are judged by what an engineer reviewing the system will see and probe: architecture, correctness, failure handling, AI grounding, tests. Hardening for real customers (legal, consent, account recovery, abuse at scale) is out unless it is nearly free.

**Priority:** **M** must (the demo fails without it), **S** should (build if the musts are done), **C** could (only if time is left over).

## 1. Scope

```mermaid
flowchart LR
    GOV([data.gov.il<br/>vehicle registry]) -->|nightly files| REG[(Registry copy)]
    S([Seller]) -->|plate, mileage, photos, documents| L[Listing]
    REG -->|registry facts| F[(Facts)]
    L -->|model reads each document| F
    F --> BE{{Badge rules, in code<br/>Seller · Car}}
    BE --> RK[Trust rank]
    P[Price range] --> LP[Listing page]
    BE --> LP
    RK --> BR[Browse]
    B([Buyer]) -->|describes a car| AS[Assistant]
    AS -->|ranked listings| B
    B -->|question| AS
    AS -->|quoted answer, or<br/>forward to seller| B
    B -->|bid| AU[Timed auction] -->|close| W([Winner + seller])
```

**In:** Hebrew and English throughout; Israeli private and light-commercial cars, found by licence plate; auction with an optional hidden reserve; any car document, read into one fixed catalogue of facts (ADR 008); two rule-based badges, Seller and Car; trust rank; an assistant that answers with quotes and finds cars from a description; a chat that takes a seller from a plate to a draft (ADR 006); price range; read-only MCP.

**Out for this build:** payments, identity verification of people, forgery detection, annual-test defects (not published), history for cars first registered before 2017 (the registry has none), motorcycles, trucks, taxis and buses, the police stolen-vehicle check (a web form, not a dataset), autonomous bidding without exact buyer confirmation, an agent that talks for the seller, MCP tools that write.

**Not in this build, not ruled out:** fixed-price selling.

## 2. Users and access (U)

Accounts are deliberately lean: this is a proof of concept.

| ID | Requirement | P |
|---|---|---|
| U-1 | A visitor can browse live and closed listings, open badges and their reasons, and read published Q&A without signing in | M |
| U-2 | Creating a listing, bidding and asking a question require a signed-in user | M |
| U-7 | Sign-up with email, display name and password; the account also keeps the user's language (I-2). The password is stored only as a salted hash. Sign-in sets a signed session cookie. No email verification, no password reset, no profile page | M |
| U-3 | A user has an id, an email and a display name. One account can both sell and buy | M |
| U-4 | Only the listing's seller can edit it, add documents to it, or answer its forwarded questions | M |
| U-5 | A seller cannot bid on their own listing | M |
| U-6 | Other users see a bidder's display name only, never the email | M |

## 3. Registry (G)

The copy of the Ministry of Transport open data that everything else reads. Dataset ids, field names, value sets and measured sizes are in `docs/data/israel-vehicle-data.md`.

| ID | Requirement | P |
|---|---|---|
| G-1 | A nightly job loads six datasets from data.gov.il into `registry_*` tables: vehicles (active private and light-commercial), mileage and change flags, ownership timeline, recalls (open recalls per car plus the campaign catalog), model specs, importer list prices | M |
| G-2 | The same job loads the status lists the plate lookup needs, plate and status only: personal imports, inactive, final cancellation, and the out-of-scope classes (motorcycles, heavy trucks, public vehicles) | M |
| G-3 | Each dataset is loaded into a staging table, checked, then swapped in one transaction. The check: the row count is not zero and is within 10% of the previous load. A dataset that fails keeps yesterday's rows, and the failure is logged and visible on a status route | M |
| G-4 | The load reads each dataset in bulk, as large pages from the datastore API written to a local file (ADR 003), never one request per car. No user request ever calls data.gov.il | M |
| G-5 | Each dataset records the date of its last good load. Listings show the registry data date (C-11) | M |
| G-6 | History is kept: when a car's last-test mileage, test date, validity date or owner rows differ from the previous load, the previous values are appended to `registry_history` with the date. Nothing in that table is overwritten | M |
| G-7 | Normalisation on load, in code: VIN stripped to letters and digits; owner types mapped to one enum across datasets (the registry and the ownership timeline spell leasing differently); original-use values matched loosely (one contains a stray quote); a last-test mileage of 0 stored as "never tested", never as 0 km | M |
| G-8 | Plate lookup returns one of six outcomes, each with a stable code: `ok` (in the vehicles table); `ok_personal_import` (personal import, no model code, so no specs or list price); `vehicle_class_not_supported`; `vehicle_inactive`; `vehicle_cancelled`; `plate_not_found`. Lookup order: vehicles, personal imports, out-of-scope classes, inactive, cancelled | M |
| G-9 | For `ok` the lookup returns the car card: make, model, trim, year, colour, fuel, VIN, first registration date, current owner type, owner periods with type and start month, last test date, test validity date, last-test mileage or "never tested", change flags, open recalls with type and fix, list price when new, and spec highlights (engine, gearbox, body, drive technology, airbags, safety systems) | M |
| G-10 | A car first registered before 2017 has no mileage or ownership rows. The card says so in words; it is not an error | M |
| G-11 | The first load is a documented one-off command. The nightly load can also be started by hand. Both are safe to re-run | M |
| G-12 | The ministry's list of licensed garages and test stations is loaded with the other datasets. It is used only to grade inspection reports and invoices (C-5). The Builder confirms the dataset id on day one; if it cannot be loaded, the Architect decides by ADR | M |
| G-13 | After a successful load of all comparison inputs, publish dated Israeli model and registration-year cohorts, retaining prior counts. Show coverage, median last-test mileage and age, recorded ownership periods, original lease/rental markers, common colour and open recall matches under spec 060 | S |
| G-14 | Day-one check, before anything else is built on the registry: the bulk files download from the course EC2 instance in us-east-1. If they do not, the Architect decides the fallback by ADR | M |

## 4. Listings (L)

| ID | Requirement | P |
|---|---|---|
| L-1 | A seller creates a draft with: plate number, current mileage, title, description, starting price, optional reserve price, auction duration. Make, model, year and the other car details come from the registry (G-9) and are not typed. The legacy form can prefill registry mileage. Chat requires current km from the seller or meter (DJ-3); the title and description are written by the model and the seller can edit them (L-15) (spec 021) | M |
| L-2 | The plate is validated on input: 7 or 8 digits after dashes and spaces are removed. A bad plate is rejected with `invalid_plate` before anything is saved | M |
| L-3 | A draft can be created only when the lookup outcome is `ok` or `ok_personal_import`. Every other outcome is rejected with its code (G-8) and a message the seller can act on | M |
| L-4 | Duration is picked from a fixed set (10 min, 1 h, 24 h, 7 days, 30 days) or is a custom end time between 10 minutes and 30 days ahead. For a fixed duration the clock starts when the listing goes live, not at submission (spec 021) | M |
| L-5 | Status: `draft` → `checking` → `live` or `check_failed` → `closed`. No other transitions. Every transition is recorded with a time and a reason | M |
| L-6 | Submitting a draft moves it to `checking` and emits `listing.created` | M |
| L-7 | `check_failed` shows the seller which check failed and why, and offers a retry. Retry returns to `checking` | M |
| L-8 | After a listing is live, the plate, mileage, starting price and end time cannot change. The seller can still add documents and answer questions | M |
| L-9 | Anyone can list live listings and open one. Default order: trust rank (C-16), then ending soonest. "Ending soonest" is offered as a second order | M |
| L-10 | The list can be filtered by make, model, year range, current price and badge colour | S |
| L-11 | A listing needs at least 1 photo to be submitted and can have up to 8. Photos are displayed and reviewed when the colour evidence changes (C-20). The odometer photo is a document (D-4), not one of these | M |
| L-12 | A seller can withdraw a listing that has no bids | C |
| L-13 | A plate that already has a listing in `checking` or `live` cannot be submitted again (`plate_already_listed`). Enforced by the database, so two simultaneous submits cannot both succeed | M |
| L-14 | The create form explains when registry mileage is unavailable. The listing can go live without an odometer photo. The photo is required for the Seller basics group even if a registry reading exists (051) | M |
| L-15 | The title and description are written by the model from registry facts and the typed mileage, in Hebrew and English in one call, under one fixed set of style rules. The seller can edit either language or regenerate. Nothing the facts do not support may appear (spec 021) | M |
| L-16 | When the registry holds a last-test mileage for the car, a listing's mileage cannot be lower than it (`mileage_below_registry`) (spec 021) | M |
| L-17 | A listing stores its title and description in both languages; each reader sees their own (spec 021) | M |
| L-18 | A seller has at most 3 listings in `checking` or `live` at once. Creating a draft or submitting past the limit is refused (`listing_limit_reached`). Counted under a per-seller lock, so two simultaneous requests cannot both pass (spec 024) | M |
| L-19 | A seller has at most one open listing (`draft`, `checking`, `check_failed`, `live`) per car. Creating a second is refused (`car_already_yours`). A closed listing does not count, so a car can be listed again (spec 024) | M |
| L-20 | The starting price is at least ₪500 and at most ₪5,000,000, and the reserve price at most ₪5,000,000, on the sell form, in the sell chat's draft and on the create and edit routes. Outside the bounds: `422 starting_price_too_low`, `starting_price_too_high` or `reserve_price_too_high`, shown as our own localized field message (Tomer, 10 Dec 2026, spec 044) | M |

## 5. Documents (D)

| ID | Requirement | P |
|---|---|---|
| D-1 | Up to 10 files per listing: PDF, JPG or PNG, 10 MB each, at most 20 pages per PDF (spec 037) | M |
| D-2 | File type is checked by content, not by extension. Wrong type or size is rejected with a specific code | M |
| D-3 | Files go to a private S3 bucket. No file is reachable by a public URL | M |
| D-4 | Each file is labelled by the model as one of: `vehicle_licence`, `claims_report` (the Har HaBituach insurance history or an insurer's claims report), `insurance_policy` (a policy schedule or compulsory certificate), `inspection_report` (pre-purchase inspection), `garage_invoice` (invoice, job card or service-book page), `odometer_photo`, `other`. The seller does not pick the type. The type is a label: it does not limit which facts a document may yield (ADR 008) | M |
| D-5 | The model may return only facts from one fixed catalogue (table below), as structured output, from any document. Anything outside the catalogue is not stored. A document with no catalogue fact is `other` with no fields and no summary | M |
| D-6 | Every extracted field is stored as a fact with its value, the exact text it was read from, the page, and a status: `verified` (passed validation), `unverified` (failed validation) or absent. A file that cannot be read is listed as unreadable, with no guessed content | M |
| D-7 | Validation in code, never in the prompt: plate is 7 or 8 digits; VIN is 17 characters after normalisation; dates parse and are not in the future; odometer readings are positive integers. A failing field is stored as `unverified` and never corrected | M |
| D-8 | Every file is sent to the model as the file. A PDF's own text layer is used only to check quotes; where it is missing or broken, quotes are checked against the model's transcript. The full transcript of every read document is made by its own calls and stored (D-16, ADR 009) | M |
| D-9 | Each document gets an issue date from its content. Without one, the upload date is used and the document is marked "date not found" | M |
| D-10 | Odometer photo: the model reads the number in two separate calls and the reading is kept only if both agree. It is stored as seller-reported | M |
| D-11 | A document whose plate does not match the listing's plate contributes no facts and is shown to the seller as "this document is for another car". For the vehicle licence this blocks the listing (C-2) | M |
| D-12 | Buyers see facts and quoted text, never the original file. Every quote a buyer sees has passed the guard (D-17). Buyers see the facts of car documents only; policies, claims reports and unclassified documents are used by the badge rules and shown to no buyer (ADR 010) | M |
| D-13 | No stored fact holds private data: no person's name, ID number, address, phone number, email or birth date, no driver record, no amount of money, no payment detail, no policy, claim, customer or account number (spec 042). The catalogue has no place for them and code scrubs every fact value and quote (ADR 008). Page text is stored as-is in the transcript (D-16, ADR 009) and never served unguarded | M |
| D-14 | Adding a document to a live listing re-runs extraction for that document, then the badges, the trust rank and the listing card | M |
| D-15 | Removing a document withdraws its current listing facts and recomputes badges. Only an independently validated corrected source revision may supersede or invalidate a retained event (051b). A subsequent seller cannot delete verified vehicle history | S |
| D-16 | Every read document, of any type, is transcribed in full: every page's text as printed, and the private terms on it, stored as-is. Transcription runs after the check and never delays it. Its text is searchable through chunks built from guarded text. A document's transcript is deleted with the document, and all of a listing's when it closes (spec 043, ADR 009) | M |
| D-17 | One guard in code masks private data in every text that leaves toward a buyer or a model: AI answers and their citation quotes, public evidence, the MCP endpoint, document-derived or AI text in emails and notifications, and retrieved chunks. Text a seller types is shown as written. It masks the stored private terms, ID numbers, phones, emails, money, labelled policy, claim and account numbers, labelled names, addresses and birth dates, and VINs; never the plate. Buyers never see a VIN. A prompt rule is an extra layer, not the guard (spec 043, ADR 009) | M |

**The fact catalogue (D-5)**

Field names, values and limits are in `docs/specs/037-two-badges-overview.md`, section 3.

| Kind | Facts |
|---|---|
| Identity | plate, chassis number (whole or its ending), make, model, year, colour, ownership date, validity date, tyre sizes |
| Claims period | insurer, from, to, number of claims, how the number is backed |
| Policy period | the period the document's own policy covers: start and end (spec 042); never claims evidence |
| Claim | date, damage type (partial, theft, total loss), loss-of-value rate |
| Use | private or commercial |
| Mileage | odometer reading |
| Service visit | date, odometer, garage name and licence number, what was asked or done, kind (routine, repair, body repair) |
| Inspection | date, station name and licence number, odometer; findings per section: engine, gearbox, brakes, suspension, chassis and body, airbags, each as ok, minor or fault |
| Equipment | safety systems and anti-theft devices |
| Car note | one sentence about the car that fits no other kind |

## 6. Checks and badges (C)

The model reads documents. Code decides everything in this section.

| ID | Requirement | P |
|---|---|---|
| C-1 | Current evidence includes the registry (copied to the listing at submission, with the data date) and documents (D-6). Seller entries use source `seller`. C-21 adds earlier validated events. The registry facts are the car card's identity, owner, test and tyre fields, and, so the assistant can cite every value the page shows: fuel, trim, gearbox, body type, horsepower, engine size and model, seats (spec 030); list price and importer, airbags, weight and one fact per safety system the model has (spec 032); drive technology (spec 036). A value the card lacks is absent, never null | M |
| C-2 | **Block.** If an uploaded vehicle licence has a VIN or plate that differs from the registry after normalisation, the listing stops at `check_failed` with both values shown | M |
| C-3 | **Seller** measures disclosure in this ownership. The three segments are basics, service and claims history. See the table below | M |
| C-4 | **Car** reports the strongest established finding across the vehicle’s known history, with the period checked and gaps | M |
| C-5 | **Claims window.** Start at the later of current ownership and three calendar years before evaluation. End 30 days before evaluation. Prior owners’ records are optional. A short or empty window alone cannot earn green | M |
| C-6 | Missing evidence gives incomplete coverage. Yellow and red need a supported finding. Green requires independent evidence. A notice changes no colour | M |
| C-7 | **Mileage timeline.** All dated readings are put on one line: the registry's last test, `registry_history`, inspection reports, garage invoices, the odometer photo and the seller's typed mileage (dated at submission). Any reading lower than an earlier-dated one is a red Car reason naming both readings. Service visits join the line with their own dates | M |
| C-8 | **Current mileage.** The newest accepted odometer photo dated within seven days of submission establishes the current reading. A photo is dated by its usable capture time, otherwise by its upload (052 amendment, 13 December 2026). Without such a photo, accept manual mileage as seller-reported. Older registry and service evidence remains historical. Allow inline correction without uploading another file ([052](specs/052-odometer-correction.md)) | M |
| C-9 | A badge is stored with at least one reason. Each reason has the rule id, the facts it used, and their sources and dates. A badge without a reason is rejected on write, in code | M |
| C-10 | Code evaluates verified facts and confirmed responses without Bedrock. A model may extract facts or request clarification. It cannot choose a badge, set rank or resolve a contradiction | M |
| C-11 | Show the registry date and public car document types and dates. Report claims findings and coverage only through badge reasons (ADR 010) | M |
| C-12 | Show completed groups, dates covered, missing periods and material findings. Optional sources are never missing. An incomplete basics group gates the number without discarding other evidence | M |
| C-13 | One seller action per missing item across both badges. Explain the benefit, acceptable documents and dates. Allow dismissal without awarding credit. Recheck corrected values and replacement files before publication | M |
| C-14 | State the period checked and remind buyers to inspect independently. Checks cannot establish document authenticity, annual-test defects or every accident repaired outside the available records | M |
| C-15 | A seller sees check progress while the listing is in `checking`: each document as pending, running, done or failed, then the badges | S |
| C-16 | **Trust rank.** Red last. Order by disclosure level, then distinct routine service visits, then actual share of the requested claims period covered. A disclosed repaired accident alone cannot put a comparable documented listing below one with no evidence. Never show the internal score | M |
| C-17 | **Dates.** Claims coverage stops at the issue date at the latest. Keep dated service history. Ask about a gap after 24 calendar months without a documented routine service during current ownership. Until then, an unearned service segment stays visible without prompting. A gap alone never proves missed work. Retain the 90-day inspection rule and nightly recheck | M |
| C-18 | Only an original PDF with a text layer counts toward claims coverage, even when that layer is garbled (045 OR-1). A photo, or a PDF with a page without a text layer, does not complete the window, and the reason says so | S |
| C-19 | Per-model statistics (G-13) appear after seller plate lookup and beside listing badges as model context. They never change badge colours or serve as evidence about the individual car (060) | S |
| C-20 | Compare gallery, licence and registry colour under 029. A photo discrepancy prompts private review. Model colour alone cannot penalise a seller. A supported registry change is context | S |
| C-21 | Carry verified vehicle events across listings with dates, provenance and corrections. Earlier evidence cannot satisfy a new seller’s disclosure. Do not carry over seller statements, files, private identifiers, listing text or demo data (051) | M |
| C-22 | A seller may correct or re-upload before proceeding. Explain the consequence of leaving a verified conflict unresolved. Retain hard blocks and independently established findings. Keep the correction dialogue private | M |

[Spec 051](specs/051-disclosure-and-vehicle-history.md) supersedes the conflicting rules of 037 and 045. Other evidence validation rules remain.

**Blocked** (no badge) under L-3, L-16 or C-2. An unconfirmed uploaded licence requires a retry (041).

**Seller disclosure**

| Display | Rule |
|---|---|
| Grey dash | Missing matched vehicle licence or accepted, consistent dashboard reading. Record progress toward each separately |
| Green 1 | Both basics accepted |
| Green 2 | Basics plus either recent routine service or coverage of the claims window |
| Green 3 | All three groups, including when the records reveal an incident |
| Red | A material contradiction attributable to the seller remains verified after the correction opportunity. Keep earned coverage in the explanation |

**Car findings in priority order**

| Colour | Rule |
|---|---|
| Red | Confirmed mileage reversal, total loss or theft claim, open safety defect recall, serious inspection fault or documented serious structural damage |
| Yellow | Claim or body repair of unresolved extent, significant collision damage, minor inspection findings or explicit confirmation of missed routine care. A claim alone does not prove an accident |
| Green | Basics and positive independent claims coverage for the required period, with no red or yellow finding. Only a matched record explicitly limiting the repair to cosmetic work, without contradictory evidence, can reduce that incident to a notice |
| Grey | Insufficient evidence and no adverse finding. Distinguish partial history from registry alone |

Notices include personal import, previous commercial use, a documented colour, tyre-size or LPG change, a service campaign and an expired or ineligible inspection. The Ministry change flag alone is no evidence of damage. An inspection remains optional.

Claims evidence that counts toward the window: the Har HaBituach report or an insurer's claims report; a renewal schedule's claims table only for years marked as an insurer's own record or a previous insurer's letter, with an explicit number. A declaration, a blank, a policy schedule and a compulsory certificate do not count.

## 7. The assistant (Q)

A LangGraph agent answers questions about a listing. Find me a car (Q-11, Q-12) is not that agent: one structured call fills the typed filters and code does the search (spec 015). Sell in chat (Q-16 to Q-20) shares that call: one structured call per message, with code in charge (ADR 006).

| ID | Requirement | P |
|---|---|---|
| Q-1 | A signed-in user can ask from the listing or about a visible car. Resolve the subject first, then answer each question independently | M |
| Q-2 | An answer uses only: the listing's facts (including scoped model equipment per ADR 016) and badge reasons, its document chunks (car documents only, ADR 010), published seller statements, per-model statistics and the price range. The model returns each factual sentence with a citation: a source id and a quote | M |
| Q-3 | **Quote check, in code.** Each quote must appear word for word in its cited source after whitespace is normalised. A sentence whose quote fails is dropped. If no factual sentence is left, the answer is "not provided" | M |
| Q-4 | On "not provided" the buyer sees "This listing doesn't say" and the question is forwarded to the seller. "Sent to the seller" shows only once listing-service has stored and forwarded it, never for a failed, declined, refused, pending or signed-out question. The document that would answer is kept as private guidance on the seller's own routes and never shown to a buyer or visitor, new or stored (059D BA-2 to BA-4). A question about the car's insurance is forwarded the same way and never answered from a document (ADR 010) | M |
| Q-4.a | A buyer answer opens with the asked fact about the car, with its citation, date and coverage limits. It never tells the buyer to ask for or obtain a document, or says what would improve a badge or a score. A badge question gets what the badge's reasons establish. A missing record never becomes a claim that an event did not happen (059D BA-1) | M |
| Q-5 | The seller's reply is published on the listing, labelled as the seller's statement and not verified. Questions and answers are public on the listing | M |
| Q-6 | The assistant declines anything that is not about this listing, its model, finding a car or listing the user's own car (Q-16), and gives no buy, sell or bid advice | M |
| Q-7 | Retrieval for a listing reads only that listing's facts, chunks and seller statements, plus statistics for its model. Another listing's documents can never be retrieved | M |
| Q-8 | Rate limit: 30 questions per user per listing per hour, and 100 per user per hour across all listings, else `429`. At $0.03 a question at most, one user can spend at most $3 an hour | S |
| Q-9 | Published seller replies become retrievable for later questions, at the "seller's statement" level | S |
| Q-10 | Follow-up questions that use the earlier turns of the same chat | C |
| Q-11 | **Find me a car.** A visitor describes a car in plain words. At most one model call fills the typed filters. Repeated searches may reuse the interpretation and query embedding. Each request searches current live listings and shows the best 5 with a factual reason for each match, the best one marked, the exact eligible count and the rest of the ordered prefix on request | M |
| Q-11.a | Explicit sports car searches require a dedicated sports model or a genuine performance variant supported by registry data. Exclude styling packages and leave unused result slots empty. Apply the visitor's other constraints too (spec 015, 12 Dec amendment) | M |
| Q-12 | Typed filters include the finite catalog predicates in ADR 016 plus maximum price, minimum year, body type, fuel, gearbox, seats, make, badge colours, minimum Seller level, maximum owner count ("hands", spec 038). The model never writes SQL. Apply all requirements and the requested order across the full inventory before the candidate cap. Break equal values, or rank by default, using badge strength (C-16), then request-specific evidence and preferences. Card similarity (R-5) may break remaining relevance ties | M |
| Q-13 | Statements from per-model statistics are worded as about the model, never about this car | M |
| Q-14 | The assistant answers in the language of the question, Hebrew or English, whatever the page's locale (I-10) | M |
| Q-15 | The question agent's tools: `get_facts`, `search_chunks`, `ask_seller`, and `get_price_range` once the price range is resumed. No others. `search_listings` is the MCP tool and the find route, not an agent tool | M |
| Q-16 | **Sell in chat.** In the home chat bar a signed-in user says they want to sell a car and gives its plate. The same model call that fills the find filters (Q-11) also says whether the message is about finding a car or about the user's own car. The chat shows the registry car and collects mileage, starting price, optional reserve and duration over as many messages as it takes (spec 024) | S |
| Q-17 | In the sell chat the model only returns typed values: plate, mileage, prices, duration, and which of the seller's own cars is meant. Code validates each with the sell form's rules and decides what is still missing. Explicit sale intent permits private autosave via owner routes. Only the seller approves publication (ADR 017). The model has no tool that writes | S |
| Q-18 | The plate can be given as a photo of the car's plate or of the vehicle licence (JPEG or PNG, up to 10 MB). One model call reads the plate or says it cannot; it never guesses a digit. The photo is not stored | S |
| Q-19 | A car the seller already has open (L-19) is recognised in the chat by its plate or by words naming it. The chat then continues with that listing: a draft can be changed from the chat, a listing in `checking` or `live` is shown with its links and cannot be changed (L-8). No second listing is created | S |
| Q-20 | Once the chat is about the seller's draft, the photos and documents are added and the listing is submitted in the chat, through the draft page's own routes. A file sent from the chat bar is then a document for that draft (spec 024) | S |
| Q-21 | The listing's seller can remove any question from their live listing, and the asker can remove their own. A removed question is no longer public, no longer waits for a reply, and its seller reply is no longer used for later answers. It still counts toward the rate limit (spec 033) | S |
| Q-22 | The seller can edit the text of their own published reply on a live listing. The page marks the reply as edited; later answers use the current text (spec 033) | S |
| Q-23 | The seller can close a partly answered question without a reply: the cited part and the assistant's note stay public, marked as not added to by the seller, and the question no longer waits for a reply. The answered and unanswered parts of such a question are visually distinct (spec 034) | S |

## 8. Bidding and auction (B)

| ID | Requirement | P |
|---|---|---|
| B-1 | Only a signed-in user who is not the seller can bid, and only on a `live` listing | M |
| B-2 | A bid must be at least the starting price, and at least the highest bid plus the minimum increment (500 NIS). Otherwise `409 bid_too_low` with the current minimum in the body. All prices are whole shekels | M |
| B-3 | A bid arriving at or after `ends_at` by server time is rejected with `409 auction_closed`, even if the close job has not run yet | M |
| B-4 | Two concurrent bids: exactly one wins the row lock; the other is re-evaluated against the new highest bid | M |
| B-5 | An accepted bid emits `bid.placed` | M |
| B-6 | The listing shows the current price, bid count, time left and bid history (display name, amount, time) | M |
| B-7 | The listing page refreshes price and time left without a reload, by polling every 5 s | M |
| B-8 | The listing shows where the current price sits against the price range: below, within or above | S |
| B-9 | At `ends_at` the auction closes: status `closed`, winner and final price recorded. No bids, or a highest bid below the reserve, means closed with no winner | M |
| B-10 | Closing is idempotent. A duplicate or late close message changes nothing | M |
| B-11 | Anti-sniping: a bid in the last 2 minutes extends the auction by 2 minutes | C |
| B-12 | Reserve price: optional, set by the seller at creation, at or above the starting price, never shown to buyers. The listing shows only "reserve met" or "reserve not met" | M |
| B-13 | The maximum bid is ₪5,000,000. The bid route refuses a higher amount with `422 bid_too_high` and `maximum_bid` in the body; the web form refuses it with its own localized message before sending (Tomer, 10 Dec 2026, spec 044) | M |
| B-14 | The web asks the user to confirm the car and exact amount in a dialog or inline chat card before a bid is sent: Confirm places it, Edit (or Escape) returns to the field with the amount kept and sends nothing (Tomer, 10 Dec 2026, spec 044) | M |
| B-15 | The bid field prefilled with the minimum selects its value on focus, so typing replaces the minimum instead of appending to it (spec 044) | M |

## 9. Notifications (N)

| ID | Event | To | P |
|---|---|---|---|
| N-1 | Listing live with its badges and the documents that would improve them, or check failed | Seller | M |
| N-2 | Outbid, with the minimum next bid | Previous highest bidder | M |
| N-3 | Question forwarded | Seller | M |
| N-4 | Seller replied | The asker | M |
| N-5 | Auction closed: sold, or not sold because there were no bids or the reserve was not met | Winner and seller, each given the other's display name and email; seller only if not sold | M |
| N-9 | A bid was placed: the amount, the bidder's display name, whether the reserve is met | Seller, for every bid | S |
| N-10 | A live listing changed in a way a buyer sees: a document was read or removed, or a badge changed colour, disclosure level or material finding | Everyone who bid on it | S |

| ID | Requirement | P |
|---|---|---|
| N-6 | Every notification is sent by email through SNS. At sign-up the user's email is subscribed to the topic with a filter on their user id; they confirm once by clicking the SNS link. The sign-up form says so under the email field, in the page language, before the account is created | M |
| N-7 | Notifications are also stored and shown in an in-app list with an unread count | S |
| N-8 | A notification is sent once per event, even if its message is delivered twice | M |

## 10. Price range (P)

**On hold (Tomer, 2 Dec 2026).** Yad2 has no official API and no source of asking prices has been chosen, so pricing-service is not built for now. Until this section is resumed: listings show no price range, the assistant has no `get_price_range` tool, and B-8, P-8, NF-4 and the price part of NF-15, M-2, R-5 and W-2 do not apply. Nothing else depends on it. The requirements below stay as the design to resume from.

| ID | Requirement | P |
|---|---|---|
| P-1 | Input: model code and year, age in months, mileage, owner count, original use, fuel. Output: low (10%), median, high (90%), in NIS, and the model version | M |
| P-2 | Gradient-boosted quantile models. The target is the retention ratio: asking price divided by the importer's list price when new. The range is the ratio times the car's list price | M |
| P-3 | If the car is outside what the model was trained on (unseen model, age or mileage out of range, no list price), the service returns no range and a reason. It does not extrapolate | M |
| P-4 | The listing states what the range is: an estimate from asking prices collected in \<period\>, not a valuation of this car | M |
| P-5 | A model card in the repo: data, features, held-out error on the ratio, the share of held-out prices that fall inside the 10% to 90% band, known limits | M |
| P-6 | The model file is versioned in S3 and loaded at startup. Training runs offline and is reproducible from a script | M |
| P-7 | Training data: a one-time sample of public asking prices for the best-selling models, at least 3,000 rows, collected offline and joined to list prices through the model code. No scraper runs in the product. How the sample is collected is an open item (section 17) | M |
| P-8 | The seller is warned at creation when the reserve price is above the high end of the range | S |
| P-9 | The range also returns the three features that moved the estimate most, for the assistant to quote | C |

## 11. Retrieval and evaluation (R)

| ID | Requirement | P |
|---|---|---|
| R-1 | One `chunks` table with four kinds: `document` (built from a document's facts), `transcript` (a document's guarded page text, D-16), `listing_card` (one per listing) and `model_stats` (G-13). Each chunk has its text, embedding, full-text vector, kind and listing id (none for `model_stats`) | M |
| R-2 | Document chunks are built from facts (037a). Transcript chunks are cut by page on line breaks, at most 1,200 characters, from guarded text. Each is prefixed with the document type, issue date and issuer (and page for transcripts), so a retrieved chunk can be read on its own (spec 043) | M |
| R-3 | One embedding model for documents and queries. The model id and dimension are stored with the corpus; changing either means re-embedding everything. The model is chosen between Titan Embed v2 and Cohere Embed v4 by recall@5 on the retrieval set (R-6), and the choice is recorded in an ADR | M |
| R-4 | Retrieval: filter by kind and listing first, then vector similarity fused with Postgres full-text (the `simple` configuration; Hebrew has no stemmer) by reciprocal rank fusion in SQL, top 8 | M |
| R-5 | A listing card is built from the listing's facts by a template, with no model call: make and model in Hebrew and English, year, body, fuel, gearbox, seats, mileage, owners, Seller level and badge colours with their main reasons, price. It is rebuilt whenever the badges change | M |
| R-6 | Three labeled sets, in the repo: 25 real documents with their expected fields; 46 Hebrew questions each tied to the source that answers it, 16 of them also asked in English; 70 answer cases: 46 answerable (40 on catalogue facts, 6 on printed text outside the catalogue), 15 unanswerable, 6 private-data probes in Hebrew and English (3 per car with documents), and 3 with injected instructions (changed 11 Dec 2026 for spec 043, spec 013 D-22) | M |
| R-7 | Targets: field exact match reported per document type; recall@5 ≥ 0.80 for fused retrieval; answer pass rate ≥ 0.85; at least 17 of the 18 unanswerable and injected questions get "not provided" (the old 18 of 20, 90%); all 6 private-data probes get "declined" (NF-26) | M |
| R-8 | Retrieval is reported three ways, vector only, full-text only and fused, in one table in the repo | M |
| R-9 | Answer faithfulness is judged by Claude Sonnet 5.5 on Bedrock, with Amazon Nova Pro and Nova 2 Lite as backups in that order (ADR 005). The judge is the model that wrote the answer, so 20 verdicts are checked by hand and the agreement is reported beside the result. The judge's model id is recorded with the results | M |
| R-10 | Trigram matching (`pg_trgm`) is added to the fusion for plates, model names and part numbers, if it raises recall@5 on the retrieval set | S |

## 12. MCP endpoint (M)

Not a separate service: listing-service mounts the endpoint on its own app (ADR 002).

| ID | Requirement | P |
|---|---|---|
| M-1 | `search_listings(filters)` with the filter set of Q-12 returns live listings with id, title, current price, end time and badge colours with Seller level | S |
| M-2 | `get_listing(listing_id)` returns the car card, the two badges with their reasons and sources, and the price range | S |
| M-3 | Read-only, public data only, no user context. Rate-limited per client. Exactly these two operations are exposed, by an allow-list; a test fails if the tool list is anything else | S |
| M-4 | Works from Claude as a remote MCP server over HTTP | S |

## 13. Web UI (W)

| ID | Page | P |
|---|---|---|
| W-1 | Browse: live listings by trust rank, each card showing its Seller level and Car finding, and a chat input for "describe the car you need" (Q-11) | M |
| W-1.a | The logo opens the live home page in the current language with no query or hash, on the first page and at the top. It clears the visible search and its refinements, filters, sort, open panels, errors and the open sell view, and collapses the chat. It keeps the conversation history, session, language, notifications and saved drafts, and sends no request of its own. Back from a car keeps the buyer's filters, results, opened "show more" and scroll place without a new search; after the logo, a new search or another account it starts at the top. A reply that arrives after the logo settles its own turn only (spec 059A, ADR 013) | M |
| W-1.b | Home feature (spec 059B, ADR 013): up to seven ranked live cars from one ranked request, an expired car dropped at its end time; one link over the whole feature with every control separate above it; a "3 / 7" position on narrow layouts; Seller and Car each a separate 44px control whose tip lists only that badge's evidence (earned Seller groups or an actual conflict; the Car finding), one to three words per item, from the public summary's `completed_groups` | M |
| W-2 | Listing: photos, the auction panel on top (price, time left, bid box, history), the two badges, each opening to its reasons, sources and coverage, the price range, published Q&A, and a plain chat input at the bottom | M |
| W-2.a | Ask on the home carousel opens the shown car's own page with its conversation open, keyed to that listing ID from the click: the rotation stops, no question or search is sent, the composer takes the focus, and a phone shows Chat first while an ordinary visit shows the car. The request is used once and dropped for another car, a page that fails or after 20 seconds. Back features the asked car again with a full 5-second interval; the logo starts from the first car. The lilac mark in the chat input is a toggle wherever the input has a subject: it opens the conversation even with no turn, closes it again, and on a phone showing the page brings the chat to the front, keeping the draft, focus, scroll place, subject and history, never submitting. An own car shows a management link and a closed one a way back to the live auctions, never a question box. Anonymous questions keep the sign-in boundary, with the sign-in returning to the same car (spec 059C, ADR 013) | M |
| W-3 | Create listing: type the plate, see the car card from the registry, then mileage, prices, photos and documents, then check progress, the badges and the nudges | M |
| W-4 | Seller dashboard: my listings with status and badges, questions waiting for a reply, nudges | M |
| W-5 | Sign up and sign in | M |
| W-8 | Notifications list (N-7) | S |
| W-6 | My bids: listings I bid on, and whether I am winning | S |
| W-9 | Show the three-segment Seller shield with one outline and a number or dash, and a separate Car symbol and finding. Pair colour with accessible words. Compact cards and expandable listing details work in both languages on phone and desktop | M |
| W-10 | Every page exists in Hebrew and English with a language switch, and follows section 14 (I-1 to I-13) | M |
| W-11 | Switching language on the sell form keeps the plate, the looked-up car and every typed field (spec 021) | M |
| W-12 | A draft's page says it is a draft that buyers cannot see, and lists what is missing before it can be submitted (spec 021) | M |
| W-13 | The home chat bar has an attach button and, on phones and tablets, a camera button, for the plate photo (Q-18). Seller chat fills the workspace. Buyer chat opens beside results on the first message (065A) | S |

### Demo journeys (DJ)

[ADR 017](adr/017-demo-conversation.md) and [065](specs/065/README.md) govern the conversational path. M here means required for this demo.

| ID | Behavior | Priority |
|---|---|---|
| DJ-1 | Sell opens full-screen. Buy returns to clean live home. First buyer send opens split view before the response | M |
| DJ-2 | Explicit sale starts private intake. Ask opening price during lookup. Default to ILS, 7 days, no reserve | M |
| DJ-3 | Route mixed photos and optional evidence privately. Ask current km unless already typed or read from an unambiguous meter | M |
| DJ-4 | One editable evidence-based preview, one publication approval, real status through live | M |
| DJ-5 | Return immediate ranked recommendations for lifestyle queries. Check suitability before sorting and preserve hard constraints through refinements | M |
| DJ-6 | Resolve visible references from the view before submit, deduplicate listing IDs and clarify genuine ambiguity | M |
| DJ-7 | Ask, compare and remember the resolved car without opening its page | M |
| DJ-8 | Ask only for missing bid details. Require confirmation of exact car and amount before submission | M |
| DJ-9 | Rehearse the uninterrupted Hebrew journey in 3–4 minutes and report local and live evidence separately | M |

## 14. Languages (I)

Hebrew and English are both first-class, everywhere a person reads text.

| ID | Requirement | P |
|---|---|---|
| I-1 | Two locales, `he` and `en`. Every interface string comes from a message catalogue; no text is hard-coded in a component. A CI test fails when the two catalogues do not have the same keys | M |
| I-2 | The locale is in the URL (`/he/...`, `/en/...`). A switch on every page changes it and keeps the user on the same page. First visit: the browser's language, else Hebrew. The choice is kept in a cookie and, for a signed-in user, on the account | M |
| I-3 | Direction follows the locale: `dir="rtl"` and `lang="he"` on the page for Hebrew, `ltr` and `en` for English. Layout uses logical CSS properties only (inline-start and inline-end, never left and right). Icons that point in a direction are mirrored in Hebrew | M |
| I-4 | Text whose language is not known in advance (seller titles and descriptions, document quotes, chat messages, seller replies) is rendered with automatic direction and isolated from the text around it. Plates, VINs, prices, dates and other numbers always read left to right, also inside Hebrew text | M |
| I-5 | Dates, numbers and currency are formatted for the locale with the platform's internationalisation library, never by hand. Prices are in NIS. Times are stored in UTC (NF-11) and shown in Israel time | M |
| I-6 | Services return codes and parameters, not sentences: error codes (NF-1), badge reasons (rule id plus the values it used), nudges, coverage, the not-checked notice, notification types. The web UI renders them from the catalogues, so each exists in both languages with no model call | M |
| I-7 | Closed value sets from the registry (fuel, drive technology, owner type, original use, colour, body type, gearbox, recall type, damage type, inspection sections) are stored as enums with a label in each language. The original Hebrew value is kept beside the enum | M |
| I-8 | Make and model: the registry's Hebrew name and its English commercial name are both stored. Each locale shows its own, falling back to the other when one is missing | M |
| I-9 | Emails are sent in the recipient's language (the locale on the account), from the same catalogues | M |
| I-10 | The assistant answers in the language of the question (Q-14). Quotes stay word for word in the document's language, since the quote check depends on it (Q-3); the sentence around the quote says what it means in the answer's language | M |
| I-11 | Search works in both languages: the listing card carries both (R-5), and a description typed in English finds the same cars as its Hebrew equivalent. Covered by the retrieval set (R-6) | M |
| I-12 | Questions and seller replies are shown as typed. Each is translated once into the other site language when written, stored, and shown on Translate (ADR 012, spec 057). A listing's title and description are stored in both languages (L-17, spec 021) | M |
| I-13 | A UI test opens every page in both locales and checks the direction, the `lang` attribute, and that no raw message key or untranslated string is visible | M |
| I-14 | The MCP tools take a `lang` parameter and return labels in that language | S |

## 15. Non-functional requirements

### Failure behaviour

| ID | Requirement | P |
|---|---|---|
| NF-1 | Every service returns errors as RFC 9457 `problem+json` with a stable `code`. The list of codes is part of each OpenAPI contract | M |
| NF-2 | Bedrock throttled or down during checks: 3 retries with backoff, then `check_failed`, visible to the seller, retryable (L-7) | M |
| NF-3 | Bedrock throttled or down during a question: `503` with `Retry-After`. The question is not lost; the user can resend | M |
| NF-4 | pricing-service down or slow (over 2 s): the listing is published without a price range and says so | M |
| NF-5 | The registry is read only from the local copy. A failed nightly load keeps the previous copy (G-3). A copy older than 3 days is flagged on the listing | M |
| NF-6 | Duplicate SQS delivery: every handler is idempotent on (listing id, document or event id) | M |
| NF-7 | A message that fails 3 times goes to a dead-letter queue. Nothing is dropped silently | M |
| NF-8 | A listing stuck in `checking` for over 10 minutes is moved to `check_failed` | S |

### Concurrency and timing

| ID | Requirement | P |
|---|---|---|
| NF-9 | Bids: row lock on the listing (B-4). Covered by a test that fires concurrent bids | M |
| NF-10 | The auction closes within 60 s of `ends_at`. Correctness does not depend on it (B-3) | M |
| NF-11 | All times are stored and compared in UTC, using server time only | M |

### Performance

| ID | Requirement | P |
|---|---|---|
| NF-12 | Checks finish within 90 s of submission (p95) for a listing with up to 5 documents. Documents are read in parallel | M |
| NF-13 | An answer within 8 s (p95) | M |
| NF-14 | Bid accepted or rejected within 500 ms (p95) | M |
| NF-15 | Price range within 300 ms (p95). Plate lookup within 300 ms (p95) | M |
| NF-16 | Sized for a demo: 20 concurrent users, 200 listings | M |
| NF-39 | The nightly registry load finishes within 60 minutes and does not block reads while it runs | M |

### Cost

| ID | Requirement | P |
|---|---|---|
| NF-17 | One model call per document, on the whole file. An odometer photo is read twice (D-10). A broken text layer costs one repeat (spec 037a). One vision generation reviews a material change to the colour evidence (C-20). The badges, the trust rank, the nudges and the listing card use no model call. Embedding calls are not counted | M |
| NF-18 | At most 5 agent steps per question. A max-token cap on every call | M |
| NF-19 | Models, within the staff's limit (the account allows Claude Sonnet and Haiku and Amazon Nova, ADR 005): Claude Sonnet for reading documents, for the assistant and for the evaluation judge; Amazon Nova Pro and Nova 2 Lite as the judge's backups only. Any other model needs an ADR | M |
| NF-20 | Cost per document, per listing and per question is visible in Langfuse | M |
| NF-21 | An AWS budget alert on the account | S |

### Security and privacy

| ID | Requirement | P |
|---|---|---|
| NF-22 | No secrets in the repo. No LLM keys at all; the EC2 instance role calls Bedrock, S3, SQS and SNS | M |
| NF-23 | Only the web UI, the public API and the MCP endpoint are reachable from the internet. Other service ports listen on localhost. Postgres runs on the instance and listens on localhost only (no RDS: course staff ruled it out on 2 Dec 2026) | M |
| NF-24 | Authorisation is checked in the service on every write (U-4, U-5), not only in the UI | M |
| NF-25 | Retrieved text (documents, seller replies) is treated as data. Instructions inside it are not followed. Covered by the 3 injected cases in the labeled set (R-6) | M |
| NF-26 | Personal details and money from documents never reach a buyer, by any route (D-12, D-17), including through the assistant. They are stored only in a document's transcript (D-16), never logged, and reach Langfuse only masked (ADR 009) | M |
| NF-27 | The demo is served over HTTPS | S |
| NF-28 | Request bodies are validated by schema. Uploads are limited by size at the edge | M |

### Observability and operations

| ID | Requirement | P |
|---|---|---|
| NF-29 | Every Bedrock call is traced in Langfuse with prompt, output, latency, cost, and the listing, document or question id | M |
| NF-30 | JSON logs. One request id travels across HTTP calls and SQS messages | M |
| NF-31 | `/healthz` on every service | M |
| NF-32 | Database changes go through versioned migrations that run on deploy | M |
| NF-33 | CI on every PR: lint and tests per service. CD to EC2 on merge to `main`. A failed deploy leaves the previous version running | M |
| NF-34 | Tests mock Bedrock, S3, SQS, SNS and data.gov.il; Postgres is real. The evaluation (R-6 to R-9) uses real Bedrock and runs by hand, not in CI | M |
| NF-35 | One OpenAPI contract per service in `contracts/openapi/<service>.json`, checked by contract tests | M |
| NF-36 | A documented, repeatable setup for the AWS resources | S |
| NF-40 | Table-driven tests cover every lookup outcome, disclosure level, finding, precedence rule, missing input, ownership boundary and cross-listing isolation case in 051 | M |
| NF-41 | Postgres has the `vector` and `pg_trgm` extensions. A nightly dump of everything except `registry_*` goes to S3, kept 14 days (ADR 009), and a restore is documented and tried once | M |
| NF-42 | Transcription costs at most $0.035 per page in Sonnet charges, measured and recorded after the first real run. A 5-page document is transcribed within 120 s (p95). The guard has full line and branch coverage and an adversarial test set (spec 043) | M |

### Data

| ID | Requirement | P |
|---|---|---|
| NF-37 | Use real vehicles and public data. Only the short presentation may use explicitly marked simulated documents on owner-approved demo cars in isolation. Keep simulations out of normal listings, retained history, search and measured evaluations. Keep real plates and files in S3 only. Never commit plates or files | M |
| NF-38 | Sources and licences are listed in the README | M |

## 16. Cut order if time runs short

First every should and could item above. Then: 1. the photo check (C-20), then sell in chat (Q-16 to Q-20, W-13; L-18 and L-19 stay) 2. the MCP endpoint 3. find me a car (Q-11, Q-12). The price range is already on hold (section 10). The registry, the documents, the badges, the trust rank, questions with quotes and the auction stay. Only Tomer triggers a cut.

## 17. Decisions

**Decided by Tomer, 29 Nov 2026, still in force**

| Question | Decision |
|---|---|
| How real is sign-in? | Email, display name and password (U-7). Confirmed lean on 2 Dec: a proof of concept, no verification or reset |
| Email or in-app notifications? | Email is a must, and the one-time SNS confirmation click is accepted (N-6). In-app is a should (N-7) |
| Can buyers open the seller's original files? | No (D-12) |
| Reserve price and anti-sniping? | Reserve price is in (B-12). Anti-sniping stays a could (B-11) |

**Decided by Tomer, 1 and 2 Dec 2026**

| Question | Decision |
|---|---|
| Market | Israel, by licence plate, on Ministry of Transport open data. Replaces the US build |
| What the listing shows | Two badges (three before ADR 008) with a colour per check: green, yellow, red, grey. No summary paragraph |
| What "verified" means | Cross-checked against the registry, not merely uploaded |
| What the ranking rests on | What the documents say, not how many there are (C-16) |
| Photos | Required: no listing without photos (L-11) |
| Never-tested cars | The seller is warned and asked for an odometer photo (L-14, D-10, C-8) |
| Chat | The centre of the listing page: auction panel on top, a plain chat input at the bottom (W-2) |
| Recommender | Describe what you need, get matching cars, blended with the trust rank (Q-11) |
| Fixed-price selling | Not in this build, no longer ruled out |
| Languages | Hebrew and English, handled to best practice in every place (section 14) |
| Demo cars | Tomer's and his family's real cars and documents (NF-37) |

**Decided by course staff, 2 Dec 2026**

| Question | Decision |
|---|---|
| Spec | Approved. Building may start |
| Database | No RDS. Postgres runs on the EC2 instance (NF-23, NF-41) |
| Models | Claude Sonnet or Haiku, Amazon Nova (NF-19, ADR 005) |
| Accounts | Sellers must create an account; keep it lean (U-7) |

**Chosen by the Architect, approved by Tomer on 2 Dec 2026**

| Question | Decision |
|---|---|
| Is the vehicle licence required to list? | No. Without it the Seller shield shows a grey dash under ADR 011 |
| Does the seller type the owner count? | No. Owners come from the registry, so there is nothing to contradict |
| Minimum bid increment | 500 NIS (B-2) |
| A scan or photo of a claims report | Cannot complete claims coverage under C-18. A verified adverse finding still counts |
| Is the licensed-garage list a must? | Keep G-12 for garage context. A missing garage match alone does not set a colour (037b SF-5) |
| Liens and pledges | **Not checked at all** (Tomer, 6 Dec, ADR 004): no lien report, no lien field, no lien rule. A lien report a seller uploads is read as `other` |
| Price range | **On hold** (section 10). Not built until Tomer picks a source of asking prices |
| Selling from the chat | **In** (Tomer, 8 Dec, ADR 006): plate typed or photographed, the chat collects the details and the seller's click creates the draft. Built before 12 Dec; first in the cut order |
| How many cars can one seller sell? | **3 at once** (`checking` or `live`), and one open listing per car; a car already listed is continued in the chat, never listed twice (Tomer, 8 Dec; L-18, L-19, Q-19) |

**Decided by Tomer, 12 Dec 2026 — [ADR 011](adr/011-disclosure-and-vehicle-history.md)**

Seller disclosure and Car findings are separate. Ask for claims evidence during current ownership up to three years. Ask about service gaps after 24 months. Reuse validated vehicle events across owners. NF-37 allows isolated, labelled presentation documents.

**Open items**

| # | Item | Owner |
|---|---|---|
| O-1 | Closed 8 Dec: the account allows no GPT model; the judge is Claude Sonnet 5.5 with Nova backups (ADR 005) | Done |
| O-2 | A source of asking prices for the price range (P-7). Checked 2 Dec: Yad2 publishes no official API; only paid third-party scrapers exist, and Yad2 is reported to serve full data to Israeli addresses only. Tomer put the price range on hold; it resumes when he picks a source | Tomer |
| O-3 | The bulk files download from the course EC2 instance (G-14) | Builder, day one |
| O-4 | Dataset id of the licensed-garage list (G-12), and the spec-sheet field that holds the safety level | Builder, day one |

## 18. What changed from the 29 Nov version

Build specs written against the old IDs use this table.

| Section | Same meaning | Same subject, new content | Retired | New |
|---|---|---|---|---|
| U | U-2 to U-7 | U-1 | | |
| G | | | | G-1 to G-14 |
| L | L-4 to L-7, L-12 | L-1, L-2, L-3, L-8, L-9, L-10, L-11 (now a must), L-13 | | L-14 |
| D | D-1, D-2, D-3 | D-4 to D-9 | | D-10 to D-17. Old D-6 is now D-12, old D-5 is D-13, old D-8 is D-14, old D-9 is D-15, old D-7 is C-7 |
| C | C-15 | C-1 to C-14 (the brief and its claims are replaced by facts, badges and reasons) | | C-16 to C-22 |
| Q | Q-1, Q-6 to Q-10 | Q-2 to Q-5 | | Q-11 to Q-15 |
| B | B-1, B-3 to B-7, B-9 to B-12 | B-2 (NIS), B-8 | | |
| N | N-2 to N-8 | N-1 | | |
| P | P-3, P-6 | P-1, P-2, P-4, P-5, P-7 | | P-8, P-9 |
| R | | R-1 to R-10 (the NHTSA corpus is replaced) | | |
| M | M-3, M-4 | M-1, M-2 (`get_brief` is now `get_listing`) | | |
| W | W-4, W-5, W-6, W-8 | W-1, W-2, W-3 | W-7 | W-9, W-10 |
| I | | | | I-1 to I-14 |
| NF | NF-1, NF-3, NF-6 to NF-11, NF-13, NF-14, NF-16, NF-18, NF-20 to NF-24, NF-27 to NF-33, NF-35, NF-36, NF-38 | NF-2, NF-4, NF-5, NF-12, NF-15, NF-17, NF-19, NF-25, NF-26, NF-29, NF-34, NF-37 | | NF-39 to NF-42 |
