# 064 · Presentation disclosure stages

Tomer approved 300 live demo listings with simulated badge stages, clearly labelled as demo
listings, with representative photos. This spec adds a listing-only simulation of the Seller
disclosure stages 0–3 for those listings. It covers C-9, C-10, U-1 and L-10 for them.

## Brief (Architect)

Derive the stage from a strict opt-in marker in both listing titles: exactly the suffix
` · Demo S<n>/3` (English) and ` · הדמיה S<n>/3` (Hebrew), with the same `n` in 0..3. Apply it
**only** when `HISTORY_ORIGIN=presentation` **and** the listing's seller is a dedicated importer
account whose email fully matches `batch300-seller-NNN@example.com` and that cannot sign in. A
marker a user types never opts in on its own. Enforce the disclosure in both descriptions. Keep
genuine evidence, vehicle history, Car findings, document checks and Q&A untouched. Browse,
Find, the car page and every re-evaluation use the same seller shield and filters. Mark the
simulated level and its reason as simulated in both UI languages, and never claim a checked
document. No model calls, no new services, no migration.

## Fixed contract with the private importer

| Gate | Value |
|---|---|
| Database | `HISTORY_ORIGIN=presentation` |
| Seller email | full match `batch300-seller-\d{3}@example\.com` |
| Seller sign-in | `password_hash IS NULL` and no row in `listing.user_identities` |
| English title | ends with ` · Demo S<n>/3`, `n` in 0..3 |
| Hebrew title | ends with ` · הדמיה S<n>/3`, the same `n` |
| English description | starts with `Simulated demo listing.` |
| Hebrew description | starts with `מודעת הדמיה.` |

A listing that fails any gate is evaluated exactly as before. The importer writes the titles and
descriptions before its evaluation, and must re-evaluate a listing after changing either.

The marker is for the gate, not for readers: since [065L](065/A.md#follow-up-065l-header-and-titles-approved-15-dec-2026)
the web shows each title without it.

## FR

- **C-9 (gates):** every gate above holds, or the Seller verdict stays genuine. A Seller verdict
  that is genuinely red (a verified conflict) is never replaced.
- **C-10 (deterministic):** the stage comes from stored text and account state only. Stage `n`
  publishes level `n` (stage 0 is the grey dash), the first `n` groups of basics, service and
  claims, green for 1–3 and grey for 0, headline code `simulated_disclosure`, and one reason,
  `seller.simulated_disclosure`, with no facts. The Car verdict, history coverage, vehicle
  history and document checks are the genuine evaluation. The trust rank uses the simulated
  level, so browse order, `min_seller_level` and green-seller filters, Find and MCP search all
  read the same published snapshot.
- **U-1 (labelled):** the car page, cards, the featured badge tip and screen-reader text name the
  level as simulated in English and Hebrew; groups read "Simulated, not checked", never "Done".
  Card text, Q&A context, emails and MCP results read the simulated heading and reason.
- **L-10 (filters):** the stage filters and orders like a genuine level.

## NFR

- No model calls, no new service, no migration, no API contract change.
- Re-evaluating the same listing on later days keeps the same Seller badge, rank and no
  `listing.changed` event (nightly stability).

## Interfaces

- `listing.presentation_disclosure`: `title_stage`, `simulated_stage`, `with_simulated_seller`,
  applied in `evaluation.evaluate_in_transaction` right after the genuine snapshot.
- New rule `seller.simulated_disclosure` (severity `disclosure`) and headline
  `simulated_disclosure`; web strings under `badges.disclosure.*simulated*`,
  `badges.tip.simulated`, `badges.group_state.simulated`, `badges.detail.simulated`.

## Acceptance criteria

1. Stages 0–3 each publish the level, groups, colour, headline and reason above; the Car badge is
   unchanged.
2. `min_seller_level=2` returns only stages 2 and 3, highest first, in browse and Find.
3. Re-evaluation on three later days keeps the badge and rank, with no `listing.changed`.
4. Each failed gate keeps the genuine badge: a signed-up user's marker, a near-miss email, a
   password or Google identity, a description without the opening, `HISTORY_ORIGIN=genuine`, a
   partial, mismatched or altered title marker, and a marker removed before re-evaluation.
5. Both languages show the simulated wording on the row, detail, cards and tip.

## Out of scope

Importer changes (the private importer owns them), deploy, and genuine listings.
