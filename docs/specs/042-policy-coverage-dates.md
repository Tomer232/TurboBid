# Spec 042: policy coverage dates and private identifiers

Amends 037a and the catalogue in `037-two-badges-overview.md` section 3. Everything 037a says still holds unless this spec changes it.

## 1. Goal

A buyer who asks when the uploaded insurance policy is in force gets the dates the policy prints, cited to the policy. No public quote, fact or chunk shows a policy, claim, customer or account number. Implements `docs/spec.md` documents and Q&A (D-5, D-13, NF-26).

## Why (found live on 10 Dec)

```mermaid
flowchart LR
    P[policy page 1:<br/>מספר פוליסה + תקופת הביטוח<br/>on one printed line] --> M[reader call]
    M -->|catalogue has no coverage field,<br/>prompt says a policy gives no<br/>claims period for its own period| X((dates never asked for))
    C[claims report:<br/>דוח עבר ביטוחי לפוליסה NNNNNNNNNN] --> M2[reader call] --> S[scrub: IDs, phones,<br/>emails, money only] -->|number kept| Q((public quote<br/>shows policy number))
```

1. **Dates missing.** The Audi's comprehensive policy (`95d33db6…`) prints `תקופת הביטוח: מ-01/08/2026 עד-31/07/2027 (בחצות)` on page 1. The catalogue has no field for a policy's own period, and `prompts/extract.md` says a policy yields no claims period for its own period, so the reader returned only make, model, plate, use and year. The buyer question "what are the start and end dates of the coverage period?" was answered "no coverage dates". Nothing was rejected; it was never asked for.
2. **Text layer.** pypdf returns that line as `מספר פוליסה:<number>:תקופת הביטוחמ-01/08/2026-עד31/07/2027()בחצות`: words glued, colon, hyphen and brackets moved. A correct quote of the printed line fails 037a VA-2 against it, so adding the field alone would store it `unverified`.
3. **Leak.** The Audi's insurer claims report (`447762a3…`) has a public fact `claims_period.1.basis` whose quote is `דוח עבר ביטוחי לפוליסה <policy number>`. SC-1 has no pattern for a policy number and the prompt does not list it as private. It is the only such quote on the 11 public listings (checked 10 Dec), but the chunk built from that period carries it too.

## 2. Functional requirements

**Catalogue (D-5)**

- **PC-1** Two new identity-kind fields, at most one of each per document: `policy_period.from` and `policy_period.to`. The value is a date; both may be in the future (a policy uploaded before it starts). They are the period the document itself insures, from a policy schedule, renewal schedule or compulsory certificate. They are never claims evidence: no badge rule reads them, and RD-4's rule that a policy yields no claims period for its own period stays.
- **PC-2** VA-1: `policy_period.to` before `policy_period.from` makes `.to` `unverified`, as for claims periods.
- **PC-3** A `policy_period` field is `verified` only when, besides VA-2, its quote contains its own date as printed: day, month and year in that order with `/`, `.` or `-` between them, two- or four-digit year, leading zeros optional. A quote that does not carry the field's date is `unverified`.
- **PC-4** The prompt asks for the policy's own period on any document type and asks for the shortest quote that holds the label and the date (for example `תקופת הביטוח: מ-01/08/2026 עד-31/07/2027`). Both fields may share one quote.

**Quote check for glued text layers (VA-2)**

- **QC-1** For a field of a date kind (`date` and `date_may_be_future`, which includes `policy_period.*` and `claims_period.*.from/.to`), checked against a PDF text layer, when the 037a match fails: the quote passes if it is found inside **one line** of the page text after both sides drop all whitespace and the characters `: - – ( ) ,` and the right-to-left and left-to-right marks. Letters, digits, `/` and `.` stay, in order. Nothing else is relaxed; the 037a review rules (no matching across lines, no reordered match for a date) stay.
- **QC-2** QC-1 does not apply to a transcript (`read_method: image`), to non-date fields, or to the assistant's citation check (`quote_check.py`).

**Private identifiers (D-13, NF-26)**

- **PI-1** The prompt adds to the never list, and to `personal_details`, every policy, claim, customer, account, card, reference and contract number. A quote never contains one.
- **PI-2** SC-1 adds, in code, an identifier pattern: a run of at least 5 digits (with optional `-` or spaces between digit groups, not `/`), appearing within the same line next to a label, in either order with optional `:`, `#`, `מס'`, `מספר` or `no.` between them. Hebrew labels, with an optional one-letter prefix (ל ב ה מ ו ש): `פוליסה`, `פוליסת`, `תביעה`, `לקוח`, `חשבון`, `כרטיס`, `אסמכתא`, `חוזה`. English labels, any case: `policy`, `claim`, `customer`, `account`, `card`, `reference`, `ref`, `contract`. The number is the match; the label stays. SC-2 applies unchanged: a value holding a match drops the field, a quote holding one is redacted.
- **PI-3** The SC-1 exemptions stay: the listing's plate and a verified plate, VIN or VIN ending are never matched. A date (`01/08/2026`) is never matched, and a number without a label is untouched (an odometer `10043`, a garage licence `3053`).

**Chunks and the assistant**

- **CK-5** A read document with a verified `policy_period.from` or `.to` gets one chunk for the policy period, by the 037a CK-2 template, with Hebrew and English labels. Both fields reach the assistant as facts as well.
- **AS-4** `prompts/assistant.md` says these two facts are the period the policy covers, and that they say nothing about claims.

**Web (037c's fact labels)**

- **WB-1** The listing page shows the two facts in their own group, "Insurance period" / "תקופת ביטוח", with labels "Coverage start" / "תחילת ביטוח" and "Coverage end" / "סיום ביטוח", placed after the claims groups. No other web change.

**Live data**

- **LD-1** No migration. After deploy, the Architect rechecks the Audi policy and the Audi claims report with the existing seller recheck route (two Sonnet reads, about $0.17 together). The recheck rebuilds facts and chunks, which removes the stored policy number.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-17 | No new model call. Call counts per document unchanged |
| NF-26 | No log line, trace, fact, quote or chunk holds a number matched by PI-2 or listed in `personal_details` |
| NF-25 | A page that labels an invented date as the policy period still has to pass PC-3 and QC-1 on the page text; it can only set what the page shows |
| NF-34 | Bedrock and S3 mocked. Test data is made up: never the live policy number, plate or VIN |
| NF-1, NF-35 | `contracts/openapi/*.json` regenerated if a schema changes; none is expected |

## 4. Interfaces

No endpoint, event or table changes. New field names in the catalogue (037 overview section 3 and `docs/requirements.md` are amended by the docs PR that adds this spec). `CHANGELOG.md` gets one line under `## Unreleased`.

## 5. Acceptance criteria

Bedrock and S3 are mocked. Numbers below are made up.

1. **AC-1** A text-layer PDF whose page 1 text is `מספר פוליסה:5550001234:תקופת הביטוחמ-01/08/2026-עד31/07/2027()בחצות` and a mocked reply with `policy_period.from` `2026-08-01` and `.to` `2027-07-31`, both quoting `תקופת הביטוח: מ-01/08/2026 עד-31/07/2027 (בחצות)`: both `verified`, `read_method: text`, and the stored quotes do not contain `5550001234`.
2. **AC-2** Same page, the reply's quote is `מספר פוליסה: 5550001234 תקופת הביטוח: מ-01/08/2026 עד-31/07/2027`: both fields kept, the quote has `[הוסר]` in place of the number.
3. **AC-3** PC-3: `policy_period.to` `2027-07-31` quoting `תקופת הביטוח: מ-01/08/2026` is `unverified`. `.to` before `.from` is `unverified`.
4. **AC-4** QC-1 limits: the glued match does not join two lines; does not apply to a `service_visit.1.work` field or to a transcript.
5. **AC-5** PI-2: `דוח עבר ביטוחי לפוליסה 5550001234` → `דוח עבר ביטוחי לפוליסה [הוסר]`; `Policy no. 55500-01234` and `5550001234 :מספר תביעה` are redacted; `תקופת הפוליסה: 01/08/2026`, `קילומטראז - 10043`, `רשיון משרד התחבורה 3053` and a quote holding the listing's plate are untouched. A `note.1` value holding `פוליסה 5550001234` is dropped.
6. **AC-6** CK-5: a reading with both verified policy fields gives one chunk with both labels in Hebrew and English and the quote; no chunk text holds a redacted number.
7. **AC-7** No badge rule output changes for a listing whose only new facts are `policy_period.*` (existing badge tests plus one case).
8. **AC-8** Web: the two facts render under the new group in both languages (component test).

## 6. Out of scope

Coverage type (comprehensive, third party, compulsory) and insured drivers. Using the policy period in badges. A data migration of stored quotes (LD-1 covers the only live case). Notifications, sell chat and citation display, which other work owns.

## 7. Left to the Builder

The regex shape for PI-2 and QC-1 within the cases above. Where the date-in-quote check of PC-3 lives. Prompt wording.
