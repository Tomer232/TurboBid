# 032: The assistant answers about list price, airbags and safety systems

## 1. Goal and incident

A buyer who asks about a value the registry car card holds gets it back with a registry citation. Implements `docs/spec.md` evidence and AI sections; amends spec 006a F-2 again, after spec 030.

On 8 Dec, on the live Audi (release 5e98ce3), the Hebrew question "what was the list price when new?" got `not_provided` and was forwarded to the seller. The car card of that listing holds `list_price.price_nis` 302600 and the importer.

Cause, read on `main` at 5e98ce3: the same one spec 030 fixed for fuel. `registry_fact_values` in `services/listing/src/listing/facts.py` copies no list price, airbag count, safety system or weight into `listing.facts`, and the assistant sees only facts.

```mermaid
flowchart LR
    R[(registry car card<br/>listings.car)] -->|list_price, specs.airbags,<br/>specs.safety_systems, specs.weight_kg| API[public listing response]
    R -.->|never copied| F[(listing.facts)]
    F -->|get_facts| A[assistant]
    A -->|no source| S[ask_seller]
```

A second finding from the same day: the question "until when is the licence valid?" was left unanswered although `test_valid_until` is a registry fact. The model treated licence validity and test validity as two things. In Israel the vehicle licence is valid until the test validity date.

## 2. FR

- **F-2 (amended), C-1.** The registry facts stored at submission also include, when the car card has them:

  | Fact name | Car card field | Value |
  |---|---|---|
  | `list_price_nis` | `list_price.price_nis` | integer |
  | `importer` | `list_price.importer` | as registered |
  | `airbags` | `specs.airbags` | integer |
  | `weight_kg` | `specs.weight_kg` | integer |
  | `safety.<code>` | one per entry of `specs.safety_systems` | `true` |

  Same source (`registry`), status and `as_of` as the other F-2 facts. A value the card does not have is absent, not null. The card lists only the systems the model has, so there is never a `safety.<code>` fact with the value `false`: a system that is not listed has no fact, and a question about it goes to the seller as today.
- **RE-1, existing listings.** Every listing that already has registry facts and is not closed gets the missing facts of the table above from its stored car card, once, at deploy, with the `as_of` of its existing registry facts. Running it twice adds nothing. No registry lookup and no model call. Same shape as spec 030 RA-1 (`0015_registry_answer_facts.py`).
- **RE-2, Q-2, Q-3.** `get_facts` returns the new facts like any other registry fact and a sentence citing one passes the quote check. No change to the tools (Q-15) or the citation kinds.
- **RE-3, Q-14.** The answer names a safety system in the question's language (for example "מצלמת רוורס" for `safety.reverse_camera`) while the quote stays the stored text.
- **RE-4, licence validity.** The assistant answers a question about how long the vehicle licence is valid from the `test_valid_until` fact, and says the date is the test validity date from the registry. One sentence added to the answer prompt states that the vehicle licence is valid until the test validity date; change nothing else in the prompt.
- **RE-5, the page.** The buyer page shows a registry citation for these facts wherever it already shows one for a cited fact. Each new fact name has a Hebrew and an English label, including one label per safety code of `SAFETY_FLAGS` in `registry_sources.py`. No new row or section appears on the page because of this spec.
- **RE-6, badges.** No badge rule reads the new facts. Badge colours and reasons of every existing listing are the same before and after.

## 3. NFR

- **NF-24.** Every value added is already in the public listing response (`car.list_price`, `car.specs`). Nothing else is added to the answer context.
- **RE-1** runs inside the deploy's migration step in under 10 seconds for 100 listings, and its downgrade removes only the facts it can add.
- No new dependency, AWS service, model or model call.
- A listing gains at most 22 fact rows (4 values and 18 safety codes). Answer latency must stay inside the existing budget; if the context for one listing grows by more than 1,000 characters, report the number in the PR.

## 4. Interfaces

- No endpoint, event or table shape changes. `listing.facts` gets more rows with existing columns.
- Listing migration 0018, after 0017.
- If a response schema enumerates fact names, regenerate `contracts/openapi/listing.json`.

## 5. Acceptance criteria

1. **AC-1** Submitting a listing whose card has a list price, 6 airbags, a weight and three safety systems stores `list_price_nis`, `importer`, `airbags`, `weight_kg` and three `safety.<code>` facts with the value `true`, as verified registry facts with the card's data date. A card with no `list_price` or no `specs` stores none of the matching rows.
2. **AC-2** A retry from `check_failed` replaces them with the other registry facts and leaves document facts alone (006a AC-1 still holds).
3. **AC-3** RE-1: a live listing created before this change, whose card holds a list price and `reverse_camera`, has `list_price_nis` and `safety.reverse_camera` after the migration; a second upgrade adds no row; a closed listing and a draft without registry facts are untouched; downgrade removes only these facts.
4. **AC-4** The answer request for such a listing carries the `safety.reverse_camera` fact; agent-service renders it as a source whose text is `safety.reverse_camera: true` with the registry note.
5. **AC-5** With Bedrock mocked to cite that source, the stored answer is `answered` with one `fact` citation, and no question is forwarded to the seller.
6. **AC-6** RE-4: the answer prompt contains the licence-validity sentence, and a test pins it.
7. **AC-7** In the browser tests, in Hebrew and English, an answer citing `list_price_nis` and one citing `safety.reverse_camera` show the registry as the source with the localized label.
8. **AC-8** RE-6: the badge results of the existing evaluation tests are unchanged.

After deploy the Architect asks on the live Audi: the list price in Hebrew, "does it have a reverse camera?" in English, the airbag count in Hebrew, and "until when is the licence valid?" in English. Pass is the right value with a registry citation and no seller notification.

## 6. Out of scope

- Showing list price, airbags or safety systems on the listing page.
- Answering that a car lacks a safety system. The card cannot tell "does not have" from "not recorded".
- `drive_technology_he` and the remaining spec-sheet fields.
- Recalls: `recall.<recall_id>` facts exist already.

## 7. Open decisions, left to the Builder

- Whether the safety labels in the web messages are one map keyed by code or flat keys, following the existing fact-name labels.
- The exact wording of the RE-4 prompt sentence.
