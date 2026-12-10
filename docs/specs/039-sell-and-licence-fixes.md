# 039: wrong-car licences and sell-chat fixes

## 1. Goal

The live QA run of 10 Dec 2026 (024 AC-24 and the wrong-car document check) found two weaknesses in the licence check and several faults in the sell chat. This spec fixes them. It amends spec 024 (SL-5 step 3) and the C-2 block of 037b, and implements `docs/spec.md` sections 5 and 8 (listing checks, sell in chat). Requirements: C-2, D-6, Q-17, Q-19, L-4, I-13. Decisions are Tomer's, 10 Dec 2026.

What was seen, on drafts `8c745b58…` and `aca7cfc9…` of the test account:

```mermaid
flowchart LR
    P["Polo licence<br/>on an Audi draft"] --> R["reader<br/>plate verified? VIN verified?"]
    R -->|"read 1: both verified"| B1["licence_mismatch<br/>check_failed ✔"]
    R -->|"read 2: plate unverified,<br/>VIN verified"| B2["licence_mismatch on VIN only ✔"]
    R -->|"both unverified (possible)"| L["no block → listing goes live ✘<br/>(WC-1)"]
    B1 --> F["document stays 'read':<br/>its colour feeds colour_check,<br/>seller page shows its facts as verified ✘<br/>(WC-2)"]
```

## 2. Functional requirements

### Wrong-car licences (listing-service, agent reader, web)

- **WC-1 (C-2)** A `vehicle_licence` read for a listing in `checking` whose reading has neither a verified plate nor a verified VIN blocks the listing: `check_failed` with the new reason code `licence_unconfirmed`. The seller sees, in Hebrew and English, that the plate and VIN could not be read from this licence and is asked to upload a clearer copy or delete it, then submit again. A licence with at least one verified identifier that matches, and none that differs, passes as today.
- **WC-2 (C-2, D-6)** A licence that blocks a listing (`licence_mismatch` or `licence_unconfirmed`) contributes nothing about this car: no facts to Q&A, badges or `colour_check` (its colour label is not used), on any status. The block itself keeps firing for as long as that document is on the listing, so resubmitting without deleting it fails again. Deleting it and resubmitting runs the check normally.
- **WC-3** The seller's document card for a mismatched licence says it belongs to another car and shows the plate the licence carries ("This licence is for car 28364802" / "הרישיון הזה של רכב 28364802"), instead of listing its facts as verified. An unconfirmed licence says its plate and VIN could not be confirmed.
- **WC-4 (reader, VA-2)** A plate or VIN whose value is right is not marked unverified only because the model's quote is formatted differently from the PDF's text layer (dashes or spaces inside the number, a Hebrew label around it in a different visual order). The Builder finds the actual cause of the 10 Dec miss (plate `28364802` unverified on the second reading of a text-layer licence) from the reader trace or by reproducing it, and fixes that cause. The check stays strict: a number that does not occur on the page is never verified.

### Sell chat (agent-service, listing-service, web)

- **SC-1 (Q-19, amends 024 SL-5 step 3)** Which car a turn is about: a plate returned in this turn; else the own listing `my_car` names; else `listing_id`; else `draft.plate`. **New:** when `draft.plate` is set and is not one of the seller's open listings, `sell/fields` also receives that car (`current_car`: make, model, year, colour) and returns `my_car` only when the text picks another own listing by its plate or by a detail that tells it apart from `current_car` (colour, year, model, "my other …"). A reference by make alone ("my Audi", "האאודי שלי") that fits `current_car` stays on it.
- **SC-2 (L-4)** A duration the seller names that is not one of the fixed choices (10 min, 1 h, 24 h, 7 days, 30 days), such as "5 days", is not dropped silently: the turn returns the problem `duration_not_offered` on `duration`, and the chat names the allowed choices. Duration stays in the missing list unless an earlier valid value is kept.
- **SC-3 (I-13)** The sell chat's registry card shows the colour in the page's language. English uses the same colour names the listing page uses; where there is no English name, the original label is shown as today.
- **SC-4** The Hebrew registry card names the car the way the English one does: make and commercial name ("אאודי הונגריה Q3 SBACK ETRON"), not the model code (`F3NAPX`).
- **SC-5** After "Create draft" the log shows one assistant turn with one speaker label, not an empty "טורבוביד:" / "TurboBid:" label followed by a second one.
- **SC-6** Text typed into the home chat bar before the page finishes loading is not lost: it is kept, or the bar does not accept input until it can send.

## 3. NFR

- No new model call: SC-1 and SC-2 add fields to the existing `sell/fields` call. Its prompt grows by under 200 tokens.
- NF-12 is unchanged: WC-1 adds no reader or vision call.
- Tests mock Bedrock. No real model calls by the Builder.

## 4. Interfaces

- listing-service: check-failed reason code `licence_unconfirmed` (details: `fields` empty or naming what could not be confirmed). The Builder decides how a blocking licence is stored (a document status such as `other_car` on `checking` too, or a flag), as long as WC-2's "the block keeps firing" holds; today `read_documents` only returns `read` documents, so changing the status alone would silently drop the block.
- agent-service `POST /internal/v1/sell/fields`: optional request field `current_car`; optional response field for an unsupported duration (name chosen by the Builder).
- listing-service `POST /api/v1/sell/turns`: problem `duration_not_offered` on `duration`.
- Regenerate `contracts/openapi/listing.json` and `contracts/openapi/agent.json`.

## 5. Acceptance criteria

1. **AC-1 (WC-1)** A licence reading with plate and VIN both unverified on a `checking` listing ends `check_failed` with `licence_unconfirmed`, never `live`. Same with only the plate unverified and no VIN in the reading.
2. **AC-2 (WC-2)** With a mismatched licence on a `check_failed` listing, `colour_check.licence.label` is null and no fact from that document is in the listing's facts, the Q&A evidence or the badge inputs. Resubmitting with it still on the listing fails again; after deleting it, a resubmit runs the normal check.
3. **AC-3 (WC-3)** The seller page shows the "another car" sentence with the licence's plate, in both languages, and no "(verified)" facts for that document.
4. **AC-4 (WC-4)** A regression test reproduces the 10 Dec miss (with made-up page text of the same shape, not the private PDF) and passes after the fix; a plate absent from the page text stays unverified.
5. **AC-5 (SC-1)** The prompt sent to `sell/fields` contains `current_car` when `draft.plate` is not an own listing. Unit tests on the turn route: with a mocked model that returns no `my_car`, "my Audi has 46,500 km" stays on `draft.plate`. Live check by the Architect: the 10 Dec sequence (own Audi draft A, then a chat with Audi B's plate, then "My Audi has 46,500 km…") stays on B in both languages.
6. **AC-6 (SC-2)** "run it for 5 days" returns `duration_not_offered`; the chat shows the allowed choices in Hebrew and English.
7. **AC-7 (SC-3, SC-4, SC-5, SC-6)** Component or browser tests: English card colour in English for a known registry colour; Hebrew card shows make and commercial name; one speaker label after Create draft; text typed before hydration is still in the bar or sent.

## 6. Out of scope

- Deleting listings (there is no delete route; the two test drafts stay).
- Non-licence wrong-car documents (garage invoices, policies): their VIN check is unchanged.
- The live Polo's gallery photo.

## 7. Open decisions for the Builder

- How a blocking licence is stored (WC-2) and the exact sentences, in the existing catalogue style.
- The prompt wording for SC-1 and the response field name for SC-2.
- Whether SC-6 keeps the text or disables the bar until hydration.
