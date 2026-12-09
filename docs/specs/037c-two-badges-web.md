# Spec 037c: the two badges on the web

Read ADR 008 and `037-two-badges-overview.md` first, then the rule table of `037b-two-badge-rules.md`. Web only. The API is mocked from the overview's shapes; this part does not wait for 037a or 037b.

## 1. Goal

Every page that shows three badges shows two, Seller and Car, with the new notice mark. The seller sees what each document yielded, grouped by kind, and what is still missing for their own period.

Requirements: W-1 to W-4, C-11 to C-13, C-15, L-10, I-1 to I-6.

## 2. Functional requirements

- **TB-1** Badge order is Seller, then Car, everywhere: listing page tiles, browse cards, featured, seller dashboard, find results. Names: "Seller" / "שקיפות" and "Car" / "הרכב", with a one-line question under each tile ("Did the seller show everything for their ownership period?", "What do the documents and the registry show about the car?") in both languages.
- **TB-2** The tile layout is two columns on desktop and stacked on a phone. No empty third slot anywhere.
- **TB-3** Notice. A badge whose reasons include one of level `notice` (list views: `has_notice`) shows a small yellow "!" beside its colour mark. On the listing page the "!" opens the notice texts on hover, on keyboard focus and on tap, and the opened badge lists notices apart from the colour reasons. On a browse card the "!" has an accessible label and no popover. A notice never changes the tile's colour.
- **TB-4** Reasons are rendered from `badge_rules.<rule_id>` with their params. `seller.complete` and `car.clean` state the period they cover, with dates in the reader's locale. `seller.claims_not_covered` lists each uncovered stretch.
- **TB-5** Headlines exist for every reachable badge and colour: Seller green, yellow, red; Car green, yellow, red, grey. The Car grey headline says not enough was shown to judge; it is not worded as a fault.
- **TB-6** Featured listings are those whose badges are all green (was: exactly three green).
- **TB-7** Filters: the find chips and the browse query take `green` with `seller` and `car`; `no_red` is unchanged.
- **TB-8** Nudges on the seller's pages are grouped under the two badges. The `claims_report` nudge names the Har HaBituach insurance history ("הר הביטוח") as the document to get, and says it covers every insurer for three years.
- **TB-9** Document results (027) on the seller's page and in the chat attachment path: a document's facts are grouped by kind (identity, claims periods, claims, service visits, inspection, mileage, equipment, notes) with a label for every field in both languages; a repeated kind shows one row per item. The document type list includes `insurance_policy`. Unverified facts stay marked as today.
- **TB-9a** A service visit with `garage_registered` shows a small "registered garage" mark with the registered name, on the seller's page and the public page. A visit without it shows nothing extra.
- **TB-10** The public listing's document list shows the same grouping for verified facts, with the quote and page of each. No file, no file name.
- **TB-11** The fixed notice of what is not checked (C-14) gains one sentence: the Car badge speaks for the current owner's period, at most three years, and not for earlier owners.
- **TB-12** The upload hint says a PDF may have up to 10 pages.
- **TB-13** Catalogues: this part owns `web/messages/ui/*.json`. `web/messages/he.json`, `en.json` and `web/messages/email/*` are written by 037b; do not edit them here. Until 037b lands in the integration branch, tests use fixture labels.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| I-1 to I-5 | Every new string in Hebrew and English; RTL correct; dates in the reader's locale |
| Accessibility | The notice mark is reachable by keyboard, has an accessible name, and its popover closes on Escape. Colour is never the only signal: each tile keeps its text headline |
| Design | Tokens and components already in the repo (`docs/design/`, 023). No new dependency |

## 4. Interfaces

Types in `web/src/lib/api/types.ts` follow the overview: `BadgeName`, `reasons[].level`, `has_notice`, the document types. No route change.

## 5. Acceptance criteria

API mocked; Vitest and Playwright, both locales.

1. **AC-1** A listing with Seller green and Car yellow shows two tiles in that order, each with its headline and reasons; no third tile or gap at desktop and phone widths.
2. **AC-2** A Car badge with two notices shows the "!"; hover, focus and tap each open both texts; Escape closes; the tile colour is the badge's colour.
3. **AC-3** A browse card shows two badge marks, and the "!" when `has_notice` is true, with an accessible label.
4. **AC-4** `car.clean` renders its period from params in Hebrew and in English.
5. **AC-5** Car grey shows the TB-5 headline in both locales.
6. **AC-6** Featured shows a listing with two green badges and not one with a yellow badge.
7. **AC-7** The find chips send `green=seller` and `green=car`.
8. **AC-8** The seller's document row for a job card with two service visits shows two visit rows with date, odometer, garage, work and kind labelled in both locales; an unverified fact is marked. The visit with `garage_registered` shows the mark and the registered name; the other does not.
9. **AC-9** The seller sees the Har HaBituach nudge when `claims_report` is nudged.
10. **AC-10** No string `identity`, `history` or `condition` remains as a badge name in `web/src`, the fixtures or the e2e mocks.
11. **AC-11** The catalogue check passes for the ui catalogues in both languages.

## 6. Out of scope

Styling beyond what two tiles need. Rule labels and email text (037b). A consent switch for costs. Google sign-in and Gmail import.

## 7. Left to the Builder

The exact wording of headlines, questions and nudges (the Architect and Tomer review the Hebrew). Whether the notice opens as a tooltip or a popover, inside TB-3 and the accessibility row. The grouping component's structure.
