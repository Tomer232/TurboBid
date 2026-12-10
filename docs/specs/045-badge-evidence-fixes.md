# Spec 045: badge evidence fixes found on the live Audi

Amends 037a, 037b, 037c, 041 and 042. Everything they say still holds unless this spec changes it. Two PRs, built in parallel, one per part: **Part R** (reader, agent service only) and **Part D** (display, listing and web).

## 1. Goal

A seller who uploads real, complete documents gets the badge colour those documents earn, and a seller or buyer looking at a non-green badge can tell exactly what is missing. Implements `docs/spec.md` checks and badges (C-2, C-12, C-18, D-6).

## Why (found live on 10 Dec)

Tomer's Audi (listing `0ea6c2a5…`) shows Seller yellow and Car grey after he uploaded every document he has. Read-only checks of the stored facts and the source files found:

```mermaid
flowchart LR
    L[Licence PDF] -->|"quotes carry form labels that are<br/>background, not text layer"| A["A: plate, year, validity,<br/>ownership date unverified"]
    A --> S1["Seller 🟡 licence_incomplete<br/>(no field named)"]
    C[IDI claims letter] -->|"'שנת ביטוח: 2026' read as<br/>2026-01-01 → 2026-12-31"| B["B: 7 months over-claimed<br/>(IDI insured from 2026-08-01)"]
    C -->|"fonts encode Hebrew as glyph codes,<br/>reader falls back to the image"| CC["C: read_method image<br/>= treated as a scan"]
    I[Itouran certificate,<br/>the listing plate] --> D["D: marked other_car"]
    B --> S2["Seller 🟡 claims_not_covered<br/>(gap dates not shown)"]
    CC --> S2
    S2 --> G["Car ⚪ not_enough_shown"]
    X["coverage 2 of 5"] -.->|"counts the optional inspection"| S1
```

1. **Licence (A).** The Ministry licence PDF has a text layer holding only the values, glued and partly reversed: `<plate>M1פרטי נוסעים27/07/2027`, `28/07/2406/12/2628/07/24`, `4202/7/42`. The labels (`מספר רכב`, `בתוקף עד`, `מועד עליה לכביש`, `תאריך בעלות`) are part of the printed form, not the layer. The reader quoted label plus value (`בתוקף עד 27/07/2027`), the 037a/042 quote check failed, and four fields that match the registry exactly were stored `unverified`. The 037b licence match needs plate, VIN, model, year and validity date verified, so the licence counts for nothing. Every real Israeli licence PDF has this layout.
2. **Insurance year (B).** The insurer's letter lists `שנת ביטוח: 2026 … לא הוגשו תביעות`, `שנת ביטוח: 2025 לא היה מבוטח בחברתנו`, the same for 2024, and prints the current policy as `01/08/26` to `31/07/27`. The reader turned the 2026 row into a calendar year. The insurer only insured the car from 2026-08-01, so the stored period claims seven clean months the letter does not cover. This is the dangerous direction.
3. **Original or scan (C).** The same letter is a born-digital PDF whose text layer is glyph codes (`/C30 /C38 /C2F …`). The reader correctly falls back to the image for validation, but then reports `read_method: image`, and C-18 treats it as a scan. Even with full coverage it would keep Seller yellow (`claims_report_not_original`) and Car grey. **Tomer decided (10 Dec):** a PDF with a text layer counts as original even when the layer is garbled; only an image-only PDF or a photo is a scan.
4. **Other car (D).** The Itouran protection certificate prints `הננו לאשר כי ברכב מס' רשוי/שלדה: <plate>`, the listing's own plate, and was stored `other_car`. Langfuse does not keep reading outputs, so which plate the model returned is unknown.
5. **Display (1–3).** Coverage counts the optional inspection report as a missing source (Seller "2 of 5"). `licence_incomplete` does not say which field failed. `claims_not_covered` already carries its gaps in the reason parameters but the text shows only the whole window.

## 2. Functional requirements

### Part R: reader (agent service)

**A. Licence values on a text layer (D-6, C-2)**

- **LQ-1** A field on a PDF text layer whose value is printed on the page is `verified` even when its quote also holds a label that the text layer lacks. "Printed on the page" means the value's own printed form appears in the page text under the rules 037a and 042 already allow: whitespace, the 042 QC-1 glue characters, and a text layer gluing a value to the next field. A value that does not appear on the page in any allowed form stays `unverified`.
- **LQ-2** For a vehicle licence, the five fields of the 037b licence match (plate, VIN, model, year, validity date) and `ownership_date` must verify on the real layout in section 1 item 1. If a field cannot be confirmed from the text layer, the reader may read that licence once more through the image path (the 037a transcript), as it already does for a broken layer. At most one extra model call per document.
- **LQ-3** A label alone, or a value that belongs to a different field on the same line, never verifies a field. The 041 rules for plate and VIN (glued plate, partial number inside a longer hyphenated one) stay.

**B. Claims periods named by insurance year (C-17, D-5)**

- **CY-1** `claims_period.N.from` and `.to` are `verified` only when the quote holds that date as printed, day first, under 042 PC-3's rule (`/`, `.` or `-`, two- or four-digit year, optional leading zeros). A quote holding only a year (`שנת ביטוח: 2026`) never verifies a from or to date.
- **CY-2** The prompt says: when a claims row names only an insurance year and the document prints the policy period that year belongs to, give `.from` and `.to` from those printed dates and quote that line. When no dates are printed, omit `.from` and `.to`. A row saying the car was not insured with this insurer (`לא היה מבוטח בחברתנו`) is never a claims period.
- **CY-3** On the letter in section 1 item 2, the result is one period from 2026-08-01 to 2027-07-31, claims count 0, basis `insurer_report`. 037b already caps it at the letter's issue date.

**C. A garbled text layer is still the original (C-18)**

- **OR-1** `DocumentReading.read_method` reports the file. `text` means a PDF whose every page has a text layer (`has_text_layer`), even when the reader validated against the transcript because the layer was broken. `image` means an image file, or a PDF with a page without a text layer. The quote check keeps using the transcript whenever the layer is broken: only the reported value changes.
- **OR-2** No contract change: the field, its values and the listing side stay as they are. Listing uses `read_method` only for C-18.

**D. A document that names the listing's plate is not another car (C-2)**

- **OC-1** A non-licence document is `other_car` only when a verified plate differs from the listing's plate **and** the listing's plate does not appear on any of its pages (text layer or transcript) as an identifier under 041's `identifier_in_text`.
- **OC-2** Reproduce section 1 item 4 with a made-up certificate of the same layout before fixing. The PR states the cause found.

### Part D: display (listing and web)

- **CV-1 (C-12)** Coverage counts and names only the sources a badge can require. Seller: vehicle licence, claims report, mileage, and service records when the window is 15 months or longer. Car: registry, claims report, service records. The inspection report is never in `possible` or `missing`. An inspection still shows its findings and notices as today.
- **CV-2** Badges stored before this change show the new coverage after deploy, and the trust rank (C-16) is recomputed with it.
- **LI-1 (C-12, C-13)** `seller.licence_incomplete` carries which of the five match fields failed: `unconfirmed` (no verified value on the licence) and `different` (verified, but it differs from the registry, with both values). I-6 holds: codes and values, no sentences.
- **LI-2** The seller sees each failed field by name and, for `different`, both values, with the existing licence nudge. Example: "The licence's validity date and year could not be confirmed. Re-check the licence or upload a clearer copy."
- **LI-3** A buyer sees one short line naming the fields, with no values. Example: "Vehicle licence: validity date and year not confirmed."
- **GP-1 (C-17)** `seller.claims_not_covered` shows its uncovered stretches from the existing `gaps` parameter, to seller and buyer. Example: "Claims history not shown for 1 Jul 2024 – 31 Jul 2026." The Car badge's `not_enough_shown` reason shows the same stretches.
- **TX-1** Every new string is in Hebrew and English in the catalogues, and the emails and MCP output that render these reasons use the same text (I-6).

## 3. NFR

- **Cost:** Part R adds at most one model call per document, and only when a licence field cannot be confirmed from its text layer. No other path adds a call.
- **Safety:** no change makes a value `verified` that is not printed on the document. Over-claiming coverage is worse than under-claiming: when a period's dates are in doubt, it does not count.
- **Latency:** the 037a reading budget holds, including the extra call.

## 4. Interfaces

- **Agent:** no route or schema change. `read_method`'s meaning is OR-1.
- **Listing:** the `licence_incomplete` reason gains `unconfirmed: list[str]` and `different: list[{field, licence, registry}]`. Coverage loses `inspection_report`. If the badge response schema changes, regenerate `contracts/openapi/listing.json`.
- **Web:** catalogue keys for the new texts.

## 5. Acceptance criteria

**Part R**

- **AC-1 (LQ-1, LQ-2)** A test licence with the section 1 item 1 text-layer shape (made-up plate, VIN and name, same gluing and reversal) and quotes holding labels gives `verified` plate, VIN, model, year, validity date and ownership date.
- **AC-2 (LQ-3)** On the same page, a field whose value is not on the page, or whose quote holds only a label, stays `unverified`.
- **AC-3 (CY-1)** A claims period quoted as `שנת ביטוח: 2026` with from `2026-01-01` is `unverified`.
- **AC-4 (CY-2, CY-3)** The prompt text holds the CY-2 rule, and a mocked reading of the section 1 item 2 letter, quoting the policy line, stores 2026-08-01 to 2027-07-31 as verified.
- **AC-5 (OR-1)** A PDF whose layer is glyph codes on every page, read through the transcript, reports `read_method: text`. A PDF with a page without a text layer reports `image`. An image file reports `image`.
- **AC-6 (OC-1, OC-2)** A protection certificate printing the listing's plate is never `other_car`. A document printing only a different plate still is.
- **AC-7** Existing reader tests for 037a, 041 and 042 still pass.

**Part D**

- **AC-8 (CV-1)** A listing with licence, claims, mileage and service but no inspection shows Seller "4 of 4" and Car "3 of 3".
- **AC-9 (CV-2)** After the migration or re-evaluation, a stored badge with `inspection_report` in `missing` no longer has it.
- **AC-10 (LI-1–LI-3)** A licence with validity date and year unconfirmed gives a reason with `unconfirmed: ["validity_date", "year"]`. The seller page names both fields, and the buyer page shows the short line without values, in Hebrew and English.
- **AC-11 (GP-1)** A claims gap from 2024-07-01 to 2026-07-31 appears with those dates on the seller page, the buyer page and the Car grey reason.

## 6. Out of scope

- The Har HaBituach report or a Harel letter for 2024-07 → 2026-07. Tomer uploads one; no code can cover that period.
- Re-reading the Audi's live documents. After both PRs deploy, the Architect re-checks the licence, the insurer letter and the Itouran certificate (three reads) with Tomer's yes.
- Any change to which items are required, the ownership window or the colour rules.

## 7. Open decisions for the Builder

- LQ-2: value-on-page matching, the transcript re-read, or both. Pick the simpler one that meets AC-1 and AC-2.
- CV-2: a data migration or a one-time re-evaluation of stored badges.
- The exact wording of the example strings, inside the meaning given.

## 8. Decided in review (10 Dec)

- **LQ-2:** a vehicle licence whose match field fails on its text layer is read once more with a transcript (#247). Value-on-page matching was rejected: the layer holds `4202/7/42` for a printed `07/2024`, and without labels it cannot tell which field a glued value belongs to. LQ-1 is met for licences through that re-read. A non-licence document with labelled quotes that fail on its layer is unchanged.
- **LQ-3 scope:** `validity_date`, `ownership_date`, `year` and `model` verify only when their quote prints the value, on any document type. `quote_holds_date` also accepts the ISO form of the exact date, never a year alone.
- **OC-1 follow-up:** when a non-licence document prints the listing's plate, a verified `plate` that differs from it is not kept as verified, so a unit or certificate number is never published as the car's plate.
- **CV-2:** a data migration (`0026`) rewrites stored coverage and lowers `rank_key` by one coverage place per shown inspection. On 10 Dec all 24 live badges counted the inspection as missing, so no rank changed. Reason details (licence fields, gaps) reach live listings at the next `badges.reevaluate`.
- **LI-1:** `unconfirmed` also holds a field the registry has no value for. Only a value present on both sides that disagrees goes to `different`.
- **GP-1:** the gaps are part of the reason sentence; the separate "uncovered periods" list is gone. Numeric dates in these sentences are not wrapped in `<ltr>`. Accepted, pending a look at the deployed Hebrew page.
- **Known limit, not fixed:** on a text layer, a `year` quoted as its value alone verifies if the same four digits sit inside another field's date (the 037a substring rule). The real licence layer does not trigger it.

## 9. Amended after the live re-read (10 Dec, 23:05)

The three Audi documents were re-read on release `418f8f1`. Results:

- The IDI letter now gives one period, 2026-08-01 to 2027-07-31, read as `text` (CY, OR met).
- The licence verifies plate, model, validity and ownership date, but the VIN is now `unverified` and no year was returned.
- The Itouran certificate is still `other_car`.

The causes and the added rules:

- **Licence VIN.** The re-read checks every field against the transcript, which holds the VIN with its halves swapped (`1152296R35WAUZZZF`). The 041 identifier check needs the whole VIN in the quote, so it fails. The first read had verified the VIN on the text layer.
  - **LQ-4:** after a licence re-read, a field is `verified` when its quote passes against the text layer (with the 037a and 041 reordering rules) **or** against the transcript.
  - **LQ-5:** a VIN quote holding the VIN as its two halves in swapped order passes when the page holds the VIN. This is the 037a reordering rule, applied to the quote side.
- **Licence year.** An Israeli vehicle licence prints no model or manufacture year, only the month the car first went on the road (`מועד עליה לכביש`). For an imported used car that month can fall years after the model year.
  - **LQ-6:** `year` is read only from a printed model or manufacture year (`שנת ייצור`, `שנת דגם`), never from a road, registration or ownership date. The prompt says so.
  - **LQ-7:** `year` leaves the 037b licence match. The match needs plate, VIN, model and validity date. A verified licence `year` that differs from the registry is still listed under `different` in `seller.licence_incomplete`. This amends ADR 008 section 6, 037b and LI-1.
- **Itouran.** The certificate prints `מס' רשוי/שלדה: <plate>` ("licence/chassis number"). The reader stores that number as a `vin_ending`, and the listing service's SR-2 check (`facts.py`, `_stored_status`) marks any document whose verified `vin_ending` is not the end of the registry VIN as another car's. OC-1 in the agent never applied.
  - **OC-3:** a `vin` or `vin_ending` whose digits equal the listing's plate is not a chassis number. The agent keeps it `unverified`, the same way as the OC-1 follow-up, so SR-2 never sees it.

**Acceptance:**

- **AC-12 (LQ-4, LQ-5):** the AC-1 licence, with a transcript VIN quote in swapped halves, verifies the VIN.
- **AC-13 (LQ-6, LQ-7):** a licence with no year and plate, VIN, model and validity matching gives no `seller.licence_incomplete`. A verified licence year that differs from the registry lists `year` under `different`.
- **AC-14 (OC-3):** a certificate whose reply gives `vin_ending` equal to the listing's plate stores it `unverified` and the document is `read`.
- **Live check:** the Architect re-reads the licence and the Itouran certificate after deploy (two calls, inside the $0.50 approved on 10 Dec).

