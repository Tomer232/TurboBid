# ADR 004: liens are not checked

Status: accepted, 6 Dec 2026 (Tomer)

## Context

The History badge read a lien report (דוח שעבודים from the Registrar of Pledges, רשם המשכונות): an active pledge gave red, a clean report added "no pledge", and a missing one was a nudge. The vehicle licence schema also had a `lien_remark` flag.

Ordinary sellers do not hold a lien report. It is a paid search, ordered by a buyer or a dealer before a deal, not a paper the owner receives. Liens are also not one thing: a disabled veteran's car carries a Defence Ministry lien as a matter of course, and red for it would tell buyers something false about the car. Asking every seller for a document they do not have, and colouring a normal arrangement red, makes the badge less honest, not more.

## Options

1. Keep the lien report, optional, red on an active pledge (today).
2. Keep it, but show a pledge as a neutral fact instead of red.
3. Remove liens from the product.

## Decision

Option 3 (Tomer). No lien report document type, no lien field on the vehicle licence, no lien rule, reason, nudge or coverage source. A lien report a seller uploads anyway is classified `other`: kept as a file, summarised, no fields, no effect on any badge.

## Consequences

- History's sources are the registry and the claims report only (coverage out of 2). Its red rules are mileage rollback, total loss or theft, and an open safety recall.
- The assistant has no lien evidence: a buyer's lien question ends `not_provided`, and the seller can answer it in their own words (008).
- Nothing is deployed yet, so no stored data needs converting; the database's document-type constraint is narrowed in the same change (011 D-5 protects deployed releases, and there is none).
- Superseded text: requirements D-4, the D-5 field table, C-17, C-18 and the History colour table (updated in the same PR); specs 003, 004, 006, 006a, 006b and 016 where they name `lien_report` (marked, not rewritten). Spec 018 is the code change.
