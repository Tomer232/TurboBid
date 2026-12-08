# 030: The assistant answers from every registry value the listing page shows

## 1. Goal and incident

A buyer who asks about a value printed on the listing page gets that value back with a registry citation. Implements `docs/spec.md` evidence and AI sections; amends spec 006a F-2.

On 8 Dec, on a live listing with no documents, the page showed fuel "Petrol". The question "What type of fuel does this Audi use?" got no answer: the assistant asked for a vehicle licence and forwarded the question to the seller.

Cause, read on `main` at 26c1d1c:

```mermaid
flowchart LR
    R[(registry car card<br/>listings.car)] -->|fuel, gearbox, trim, body, seats| P[listing page]
    R -->|F-2 list only| F[(listing.facts)]
    F -->|get_facts| A[assistant]
    R -.->|fuel never copied| F
    C[listing-card chunk<br/>has Fuel] -.->|excluded from search_chunks| A
    A -->|no source| S[ask_seller]
```

- The page reads fuel from the stored car card (`web/src/components/listing/CarFacts.tsx`).
- The assistant sees only `listing.facts` rows (`answer_context.py: buyer_visible_facts`). `REGISTRY_FACT_FIELDS` in `facts.py` has no fuel, trim, gearbox, body type, seats or engine fields.
- The vehicle-licence field list has no fuel either, so the document the assistant asked for would not have helped.
- The prompt correctly forbids general knowledge, so with no source the model calls `ask_seller`.

The same gap holds for every listing and for gearbox, trim, body type, seats, horsepower and engine size.

## 2. FR

- **F-2 (amended), C-1.** The registry facts stored at submission also include, when the car card has them:

  | Fact name | Car card field | Value |
  |---|---|---|
  | `fuel` | `fuel` | the enum code, as `owner_type` is stored today |
  | `trim` | `trim` | as registered |
  | `gearbox` | `specs.gearbox` | the enum code |
  | `body_type` | `specs.body_type_he` | as registered |
  | `horsepower` | `specs.horsepower` | integer |
  | `engine_cc` | `specs.engine_cc` | integer |
  | `engine_model` | `engine_model` | as registered |
  | `seats` | the seat count the listing card already uses (`evaluation.py: _seats`) | integer |

  Same source (`registry`), status and `as_of` as the other F-2 facts. A value the card does not have is absent, not null. A personal import gets whichever of these its card has.
- **RA-1, existing listings.** Every listing that already has registry facts and is not closed gets the missing facts of the table above from its stored car card, once, at deploy, with the `as_of` of its existing registry facts. Running it twice adds nothing. No registry lookup and no model call.
- **RA-2, Q-2, Q-3.** With these facts present, `get_facts` returns them like any other registry fact and a sentence citing one passes the quote check. No change to the prompt's rule against general knowledge, to the tools (Q-15) or to the citation kinds.
- **RA-3, Q-14.** The answer names the value in the question's language (for example "בנזין" for `petrol` in a Hebrew answer) while the quote stays the stored text. If the prompt needs one sentence to make the model translate enum codes rather than repeat them, add it; change nothing else in the prompt.
- **RA-4, the page.** The buyer page shows a registry citation for these facts wherever it already shows one for a cited fact (`Answer.tsx` resolves `fact` citations through the listing's public facts). Each new fact name has a Hebrew and an English label. The spec rows of the page do not change, and no new row appears because of this spec.
- **RA-5, badges.** No badge rule reads the new facts. Badge colours and reasons of every existing listing are the same before and after.

## 3. NFR

- **NF-24.** Nothing that is not already buyer-visible is added to the answer context.
- **RA-1** runs inside the deploy's migration step in under 10 seconds for 100 listings, and its downgrade removes only the facts it can add.
- No new dependency, AWS service, model or model call. No change to answer latency beyond a few more lines of context.

## 4. Interfaces

- No endpoint, event or table shape changes. `listing.facts` gets more rows with existing columns.
- If a response schema enumerates fact names, regenerate `contracts/openapi/listing.json`.

## 5. Acceptance criteria

1. **AC-1** Submitting a listing whose card has all eight values stores all eight as verified registry facts with the card's data date; a card lacking one stores no row for it.
2. **AC-2** A retry from `check_failed` replaces them with the others and leaves document facts alone (006a AC-1 still holds).
3. **AC-3** RA-1: a live listing created before this change, with a car card holding fuel and gearbox, has `fuel` and `gearbox` facts after the migration; a second upgrade adds no row; a closed listing and a draft without registry facts are untouched; downgrade removes them.
4. **AC-4** The answer request for such a listing carries the `fuel` fact; agent-service renders it as a source whose text is `fuel: petrol` with the registry note.
5. **AC-5** With Bedrock mocked to cite that source, the stored answer is `answered` with one `fact` citation, and no question is forwarded to the seller.
6. **AC-6** In the browser tests, in Hebrew and English, an answer citing the `fuel` fact shows the registry as its source with the localized label.
7. **AC-7** RA-5: the badge results of the existing evaluation tests are unchanged.

After deploy the Architect runs the `turbobid-ask-ai` skill on the live Audi: the fuel question in English and in Hebrew, and one gearbox question. Pass is the right value with a registry citation and no seller notification.

## 6. Out of scope

- The listing-card chunk stays out of `search_chunks`.
- What the assistant suggests when nothing answers a question (it guessed "vehicle licence" for a value no document carries). Tracked in `docs/status.md`.
- Fuel or gearbox as fields read from a vehicle licence.
- Any change to the spec rows, their order or their styling.

## 7. Open decisions, left to the Builder

- Whether RA-1 is an Alembic data migration or a step the deploy runs; an Alembic migration is the pattern in the repo.
- Where the web labels for the new fact names live, following the existing fact-name labels.
