# Spec 018: remove liens

## 1. Goal

Take liens out of the product, as ADR 004 decides (Tomer, 6 Dec 2026): no `lien_report` document type, no `lien_remark` field, no lien badge rule, reason, nudge, coverage source or label. Implements `docs/spec.md` section 3 as updated by ADR 004. Requirements: D-4, D-5, C-6, C-12, C-13, C-17, C-18.

Two parts, two PRs, which can run at the same time: **018a** the services (listing-service, agent-service, eval, contracts), **018b** the web app. Neither depends on the other being merged first.

## 2. Functional requirements

### 018a: services

- **NL-1** agent-service: `lien_report` is gone from `DocumentType`, the classification prompt, the field schemas (`document_fields.py`), the field prompts (`prompts/fields/lien_report.md` deleted) and the chunk type labels. A lien report the model sees is classified `other` (the classify prompt no longer names it).
- **NL-2** agent-service: `lien_remark` is gone from the vehicle licence schema and its prompt.
- **NL-3** listing-service badge rules: the rules `history.active_pledge` and `history.no_pledge` are deleted; `lien_report` leaves History's coverage sources (now registry and claims report), its nudges, `ORIGINAL_REQUIRED` (C-18 now applies to the claims report only) and expiry (C-17). The module docstring's readings are updated to match.
- **NL-4** listing-service: `lien_report` leaves the document-type enum, the schemas and the contract. A migration narrows the document-type check constraint (both tables that carry it, see migrations 0005 and 0006) and turns any existing `lien_report` row into `other`, deleting that row's facts. Nothing is deployed, so this is the whole migration (ADR 004).
- **NL-5** The shared badge catalogue (`web/messages/{he,en}.json`) loses `history.active_pledge` and `history.no_pledge`. These files are read by listing-service, so they belong to 018a.
- **NL-6** `eval/src/eval/sets.py` drops `lien_report` from the document types it accepts.
- **NL-7** agent-service's find-filters prompt no longer mentions liens in the `history` badge description.

### 018b: web

- **NL-8** `lien_report` leaves the `DocumentType` union, the UI catalogue's document-type and field labels (`lien_report`, `lien_remark`, `active_pledges` in `web/messages/ui/{he,en}.json`), and `COUNT_FIELDS` in `FactValue.tsx`. Key parity still passes.
- **NL-9** Tests, fixtures and the mock API stop using lien documents. Where a test used a lien report as its example of a missing document or a nudge, it uses `claims_report` instead, so each test still covers what it covered (the History coverage example becomes 1 of 2, missing the claims report).
- **NL-10** Test questions about liens ("האם יש שעבוד על הרכב?") in the questions tests may stay: a buyer can still ask anything. Only a fixture that names a lien report as the document that would answer changes.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| Behaviour | Nothing else changes: every other rule, colour and test result is the same |
| NF-34 | Tests as today, everything external mocked |
| Contract | `contracts/openapi/listing.json` and `agent.json` regenerated |

## 4. Interfaces

Removed from every enum and schema: `lien_report` (document type), `lien_remark`, `active_pledges` (fields), `history.active_pledge`, `history.no_pledge` (reason codes). No endpoint added or removed.

## 5. Acceptance criteria

1. **AC-1** (018a, NL-1, NL-2) No `lien_report` or `lien_remark` in agent-service's schemas, prompts or contract; a reading test with a lien-style document classified `other` stores no fields.
2. **AC-2** (018a, NL-3) History coverage with registry rows and a claims report reports 2 of 2; with registry rows only, 1 of 2 missing `claims_report`. A scanned claims report still caps History at yellow (016 AC-3, the lien half removed). No rule id in `RULES` mentions a pledge.
3. **AC-3** (018a, NL-4) The migration test: a `lien_report` row becomes `other` with its facts deleted, and inserting `lien_report` afterwards violates the constraint.
4. **AC-4** (018a) `git grep -i -P "\blien|pledge|שעבוד|משכונ"` over `services/*/src`, `services/listing/migrations/versions/<new>`, `eval/src`, `contracts` and `web/messages/*.json` finds nothing but the migration's own text. Older migrations stay as they are.
5. **AC-5** (018b, NL-8, NL-9) The same search over `web/src`, `web/messages/ui`, `web/test` and `web/e2e` finds only free-text buyer questions (NL-10); Vitest, Playwright and the catalogue check are green.

## 6. Out of scope

Any replacement for liens (a neutral fact, a notice). Rewriting the older specs: they are marked superseded where they name liens. Editing old migrations.

## 7. Left to the Builder

The migration's exact SQL; which existing tests are rewritten against `claims_report` and which are deleted when they only tested a lien rule.
