# 036: A hybrid is shown, found and answered as a hybrid

## 1. Goal and incident

A car the registry's spec sheet marks as a hybrid is a hybrid everywhere a person meets it: the listing page, find me a car, the listing card and the assistant's answers. Implements `docs/spec.md` evidence, search and AI sections; amends spec 006a F-2 (as 030 and 032 did), spec 015 (the fuel filter) and I-7.

On 9 Dec, on the live site, in the browser:

- The find box, asked for "automatic hybrid family car under 60000", returned the 2021 Kia Niro PHEV and not the 2018 Kia Niro EX (23,500 NIS, automatic), which is a hybrid.
- On that Niro EX the page shows "Fuel: Petrol". The question "Is this car a hybrid?" was answered: "The national vehicle registry lists the fuel as petrol (בנזין). It does not list the car as a hybrid.", cited to the `fuel` fact. The listing's own title, written by the model at creation, says "Hybrid".

Cause, read on `main` at d70d057 and in the public dataset:

```mermaid
flowchart LR
    V[(vehicles dataset<br/>sug_delek_nm = בנזין)] -->|fuel = petrol| C[car card]
    S[(model spec sheet<br/>technologiat_hanaa_nm = היברידי רגיל)] -->|drive_technology_he, stored, read by nothing| C
    C -->|fuel only| P[listing page]
    C -->|fuel only| F[find filter<br/>listing_filters.py:84]
    C -->|fuel only| K[listing card chunk]
    C -->|fuel fact only| A[assistant]
```

- The vehicles dataset gives a non-plug-in hybrid the fuel "בנזין". Only a plug-in gets "חשמל/בנזין". The spec sheet's `technologiat_hanaa_nm` holds the truth: the four 2018 Niro rows say "היברידי רגיל".
- The loader already stores that column as `drive_technology_he` and the car card already carries it (`registry.py: _specs`), but no reader uses it.
- `docs/data/israel-vehicle-data.md` lists only "PLUG IN" and "הנעה רגילה" as its values. That is wrong; this spec's PR corrects it.

## 2. FR

- **HD-1, I-7.** Drive technology is a closed value set with an enum and a label in each language, the Hebrew original kept beside it:

  | Registry value | Enum | English label | Hebrew label |
  |---|---|---|---|
  | הנעה רגילה | `conventional` | Conventional | הנעה רגילה |
  | היברידי רגיל | `hybrid` | Hybrid | היברידי |
  | PLUG IN | `plug_in_hybrid` | Plug-in hybrid | היברידי נטען |

  A fourth registry value, "רכב חשמלי", is known and maps to no enum (decided 9 Dec, on the Builder's question): the fuel value already says electric. It is kept as the raw Hebrew text on the card and gets no fact, no Drive row, no listing-card text and no filter change. It is not logged.

  The whole value set, read by the Builder from all 102,928 public spec-sheet records on 9 Dec: הנעה רגילה 77,534; PLUG IN 8,603; רכב חשמלי 8,442; היברידי רגיל 8,349. A value outside these four is stored with no enum, logged once per load, and treated as unknown everywhere below.
- **HD-2, the car card.** The car card's `specs` gain `drive_technology` (the enum, or absent) beside `drive_technology_he`. A card built before this change is read as if it had the enum derived from its stored Hebrew value; no stored card is rewritten for this.
- **HD-3, the page.** The listing page's car table shows a "Drive" row (Hebrew: "הנעה") with the label of HD-1 when the enum is `hybrid` or `plug_in_hybrid`. No row for `conventional` or unknown. The "Fuel" row is unchanged: it keeps the registry's fuel, so the Niro reads "Fuel: Petrol" and "Drive: Hybrid".
- **HD-4, F-2 (amended), C-1.** The registry facts stored at submission also include `drive_technology` (the enum code) when the card has it, with the same source, status and `as_of` as the other F-2 facts. It has a Hebrew and an English fact-name label, and a cited answer shows it as "Drive: Hybrid" (spec 033 CL-1).
- **HD-5, existing listings.** Every listing that already has registry facts and is not closed gets the `drive_technology` fact from its stored car card, once, at deploy, with the `as_of` of its existing registry facts. Running it twice adds nothing. No registry lookup and no model call. Same shape as 030 RA-1.
- **HD-6, Q-12, spec 015.** The fuel filter treats a hybrid as a hybrid:
  - `hybrid_petrol` matches a listing whose fuel is `hybrid_petrol`, or whose fuel is `petrol` and whose drive technology is `hybrid` or `plug_in_hybrid`.
  - `hybrid_diesel` the same with `diesel`.
  - `petrol`, `diesel`, `electric` and `lpg` match as today.

  The filter set, its types and the model's output schema do not change. The "why" line of a find result names the drive technology when the hybrid filter matched through it.
- **HD-7, R-5.** The listing card's text names the drive technology in Hebrew and English when it is `hybrid` or `plug_in_hybrid`. The cards of existing live listings whose card changes are rebuilt, through the path that already rebuilds a card when badges change.
- **HD-8, Q-2, Q-3.** No prompt change is expected. With the fact present, "is this a hybrid?" is answerable with a registry citation.
- **HD-9, Q-2, Q-3 (added 10 Dec 2026).** The assistant is told what each `drive_technology` value means: `conventional` is not a hybrid; `hybrid` is a regular hybrid that is not plug-in and is not charged from a socket; `plug_in_hybrid` is charged from a socket. So "is it a hybrid, and does it charge?" about a `hybrid` car is answered in full (outcome `answer`): a hybrid that is not plug-in, cited to the `drive_technology` fact. The meaning is part of the fact's quotable text, after the value, so the model can quote the "not charged from a socket" part (amended 10 Dec 2026: as a non-quotable note, the live English answers left the charging half out).

## 3. NFR

- **NF-17.** No model call is added. No new dependency, AWS service or model.
- **HD-5** runs inside the deploy's migration step in under 10 seconds for 100 listings; its downgrade removes only the facts it can add.
- **NF-14, NF-15.** The find route's filter stays a single SQL condition; no per-listing query.
- **RA-5 of spec 030 holds:** no badge rule reads the new fact, and badge colours and reasons of every existing listing are the same before and after.

## 4. Interfaces

- No new endpoint, event or table. `listing.facts` gets more rows with existing columns.
- The car card schema gains `specs.drive_technology` (nullable enum). Regenerate `contracts/openapi/listing.json`.
- The find request and response shapes do not change.

## 5. Acceptance criteria

1. **AC-1** A lookup of a plate whose spec-sheet row says "היברידי רגיל" returns a card with `specs.drive_technology = "hybrid"`; "PLUG IN" gives `plug_in_hybrid`; "הנעה רגילה" gives `conventional`; "רכב חשמלי" gives none and no log line; an unknown value gives none and one log line.
2. **AC-2** A listing stored with only `drive_technology_he` on its card is served with the derived enum.
3. **AC-3** Submitting a listing whose card has a drive technology stores the `drive_technology` fact as a verified registry fact with the card's data date; a card without one stores no row. A retry from `check_failed` replaces it with the other registry facts.
4. **AC-4** HD-5: a live listing created before this change gets the fact from its stored card; a second upgrade adds no row; a closed listing is untouched; downgrade removes it.
5. **AC-5** The list and find routes with `fuel=hybrid_petrol` return a live listing with fuel `petrol` and drive technology `hybrid`, a listing with fuel `hybrid_petrol`, and not a listing with fuel `petrol` and drive technology `conventional` or unknown. `fuel=petrol` and `fuel=electric` return the same listings as before this change.
6. **AC-6** The find "why" line for a listing matched through HD-6 names the drive technology, in Hebrew and in English.
7. **AC-7** The listing card text of a hybrid names it in both languages; the card of a conventional car is byte-for-byte what it was.
8. **AC-8** In the browser tests, in Hebrew and English: the car table of a hybrid shows the Drive row with its label, a conventional car shows no such row, and an answer citing the `drive_technology` fact shows the registry as its source with the localized label and value.
9. **AC-9** The badge results of the existing evaluation tests are unchanged.
10. **AC-10** (HD-9) The `get_facts` result the model sees for a `drive_technology` fact has the meaning of its value, in English, in its quotable text after the value, for each of the three values; an unknown value and every other fact's source are unchanged. A mocked-model test of the question "Is this car a hybrid, and does it charge?" on a `hybrid` car accepts an `answer` whose citation quotes the "not charged from a socket" words, and the buyer's citation still shows "Drive: Hybrid" (spec 033 CL-1).

After deploy the Architect repeats the two checks of section 1 on the live 2018 Niro EX, in Hebrew and English. Pass: the find returns it for a hybrid search, and the hybrid question is answered "yes" with a registry citation.

For HD-9 the Architect asks "האם הרכב הזה היברידי, והאם הוא נטען?" and "Is this car a hybrid, and does it charge?" on the live Niro EX. Pass: outcome `answer`, saying it is a regular hybrid that is not plug-in and does not charge from a socket, cited to the registry's `drive_technology` fact.

## 6. Out of scope

- Changing the registry fuel value, the Fuel row or the `fuel` fact.
- A separate filter for plug-in against non-plug-in, or for electric range.
- The title and description the model wrote for existing listings.
- Motorcycles, trucks and personal imports beyond whatever their card already carries: a card with no spec-sheet row has no drive technology.

## 7. Open decisions, left to the Builder

- Where the Hebrew-to-enum map lives, following the fuel map in `registry_sources.py`.
- Whether HD-2's derivation happens when the card is read or in a one-off rewrite of stored cards, as long as AC-2 holds and no registry lookup runs.
- How HD-7's rebuild is triggered for existing listings (a migration step that queues the existing event, or the deploy), following 030 and 032.
