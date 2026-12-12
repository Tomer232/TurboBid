# 048 · What a listing can prove

Discussion draft for [048](../048-bilingual-search.md) S1–S7 and [015](../015-find-me-a-car.md), Q-11 through Q-14 and I-11. Local source audit at `c9f93b5`. Inventory coverage and the exact registry spellings on live auctions remain unmeasured.

**First release recommendation.** Keep the existing typed filters. Add strict price bounds, explicit odometer limits, battery-electric exclusions and a reviewed sports model and variant list. Rank supported preferences separately. Ask for measurable criteria for subjective requests. Gate each new rule on paired Hebrew and English checks against the same frozen inventory. The examples below are acceptance cases, not counts of available cars.

## Evidence at evaluation

Paths below are relative to [the listing service](../../../services/listing/src/listing/). A registry column, a saved snapshot and a searchable field have different lifetimes.

| Source | What survives and where |
|---|---|
| `registry_sources.py` → `models.py` | `registry.vehicles` holds plate-level identity. `tozeret_cd/nm` supply make code and Hebrew name, `make_en` comes from the code map. `degem_cd/nm`, `sug_degem`, `kinuy_mishari`, `ramat_gimur` supply model code/name, type, commercial name and trim. Keep `year` distinct from `first_registration` (month). |
| `registry.py:car_card`, `listings.py` | Creation saves `Listing.car` JSONB and projects `car_make`, `car_model`, `car_year`. The card combines vehicle fields with `ownership` rows, `mileage` (last test, original use, change flags), `recalls` and campaign fixes. Check `data_date`, `stale`, `missing_joins`. A listable personal import can have only plate and status. |
| `registry_sources.py:model_specs_row`, `registry.py:_specs` | Join `registry.model_specs` and `registry.list_prices` separately by make code, model code, year and model type (empty string when absent). `car.specs` copies horsepower, engine cc, gearbox, Hebrew body, airbags, weight (`mishkal_kolel`), raw and normalized drive technology and **positive** safety codes. The table keeps nullable flags in `safety` JSONB and other nonblank unmapped columns in `extra` JSONB. The card omits `extra`. `car.list_price` gives importer and original NIS price. |
| `facts.py:replace_submission_facts` | Submit replaces registry and seller rows in `facts` with source, name, value, status and as-of date. Registry values include trim, fuel, drive when known, seats, `safety.<code>`, `flag.<name>` and typed recalls. Seller `mileage` stays seller-sourced even with row status `verified`. Document readings have separate provenance. |
| `evaluation.py:evaluate_in_transaction`, `listing_evidence.py`, `badge_rules.py` | Evaluation combines evidence including documents, colour checks and test history, stores badges, trust `rank_key` and `mileage_label`, then returns bilingual card text and a model reference. `registry`, `confirmed_by_document` and `seller_reported` describe mileage evidence. A historical reading need not equal today's odometer. No versioned category profile is written here. |

**Seat exception.** Submit and evaluation call `registry.py:car_seat_count`. Search independently reads the current four-key `ModelSpec.extra["mispar_moshavim"]` via `listing_filters.py:seat_count`. The saved seat fact can diverge after reload. Use one positive whole-number interpretation across eligibility and explanations. Treat zero as unknown per the [data notes](../../data/israel-vehicle-data.md).

## Decision table

English and Hebrew phrases select the same rule. Use multiple compatible labels. Missing, conflicting or unmapped evidence cannot establish a required property or its negation. A known mismatch excludes the car. Keep unsupported requests distinct from supported searches with zero matches.

| English | עברית | Proposed eligibility and limits |
|---|---|---|
| SUV / crossover | ג׳יפון / רכב פנאי | Use `registry_body_types.py` on `specs.body_type_he` (פנאי-שטח or שדה). Blank is unknown, unmapped is `other`. No inference of four-wheel drive. |
| Sports car | מכונית ספורט | Require reviewed make plus normalized `commercial_name` and any required `trim`. Dedicated Mazda MX 5 S qualifies by model. Volkswagen POLO GTI and Hyundai I20N PERFORMANCE qualify by performance identity. Preserve distinguishing tokens across spelling variants. An ordinary Polo or i20, Audi Q3 S LINE, N Line alone, a coupé body or horsepower alone cannot qualify. Missing required variant evidence stays unknown. |
| Hot hatch | האצ׳בק ספורטיבית | Require a reviewed performance hatch variant and hatchback body evidence. Exclude MX-5. Keep styling packages separate. Never infer sports from a seller title or a substring such as “Sport”. |
| Electric / battery electric | חשמלית / חשמלית מלאה | Require `car.fuel=electric`. Exclude hybrid fuels and hybrid or plug-in drive even on a conflicting record. `registry_sources.py` maps רכב חשמלי to no separate drive code, so that null alone is expected. |
| Hybrid / plug-in hybrid | היברידית / פלאג־אין | Generic hybrid includes `hybrid_petrol`, `hybrid_diesel` and petrol/diesel with hybrid or plug-in technology. For plug-in require `plug_in_hybrid`, for non-plug-in require `hybrid`. Resolve legacy `drive_technology_he` via the same map. Mixed fuel alone leaves subtype unknown. |
| Automatic / at least seven seats | אוטומטית / לפחות שבעה מושבים | Match `specs.gearbox` from `automatic_ind` and the requested seat minimum independently. Body style proves neither. |
| First hand / privately owned | יד ראשונה / בבעלות פרטית | First hand requires `owner_count=1` from ownership rows. Zero means unknown. Current `owner_type=private` cannot establish private ownership throughout. Clarify current versus historical use. |
| From model year / age since registration | משנת ייצור / גיל מאז העלייה לכביש | Use `car_year` for year. Compute elapsed age from `first_registration` at request time to month precision. The January fallback and age bands in `services/agent/src/agent/listing_text.py` serve copywriting. They cannot prove registration age or “like new”. |
| Odometer / driving range | קילומטראז׳ / טווח נסיעה | Compare listed `Listing.mileage` in km with provenance. Never substitute `last_test_km`. At most 300 miles means at most 482 whole km. Ask which distance if ambiguous. No validated range field in this path. |
| Family car | משפחתית / רכב משפחתי | A required family car means a seat minimum of 5, applied without a question. A seat count the buyer states replaces it. Add no body type. Disclose the reading in a notice. Seats prove capacity only. Boot space and child-seat fit remain unverified. A family preference stays disclosed and ignored (S4), since no seat preference exists. Changed 12 Dec 2026, Tomer: family means at least 5 seats, no question. |
| City car | רכב עירוני | Ask for an explicit body or gearbox. Hatchback alone cannot prove compact dimensions or parking ease. |
| Luxury | רכב יוקרה | Ask for make, trim or named equipment. Brand and original list price supply no agreed luxury rule. |
| Economical | חסכונית | Clarify auction budget versus consumption or running cost. Fuel type, engine size and hybrid status cannot prove savings. No validated comparable consumption measure here. |
| Safe / blind-spot detection | בטיחותית / ניטור שטחים מתים | Offer specific equipment such as `safety.blind_spot_detection=true` or a requested airbag count. Omitted positive flags leave absence unknown. Equipment cannot establish crash protection or working condition. |
| Reliable / accident-free | אמינה / ללא תאונות | Neither claim is supported. Badges, test validity, recall counts and partial document periods cannot establish either. Offer a named badge or a documented finding with its actual scope. |
| Fun to drive | כיפית לנהיגה | Subjective. Ask whether the buyer means a sports variant or manual gearbox. Never substitute either automatically. |

`model_stats.py` and `models.py:ModelStats` group by make code, model code and year, without model type. Fleet count, recall campaigns, median last-test km, leasing/rental share and median owner count describe that group only (Q-13). They cannot fill a missing listing value.

## Search boundary

- **Today** `schemas.py:FindFilters` and `listing_filters.py` support inclusive `max_price` and `min_year`, OR within `body_type` and `fuel`, `gearbox`, `min_seats`, `max_owners`, Hebrew/English substring `make`, `no_red` and every named `green` badge. No red badge does not imply green. Plain petrol can also match a petrol-based hybrid. Exact make, model/trim, technology subtype, equipment, mileage, categories, general exclusions and preferences lack dedicated fields.
- **Mandatory** intersect independent constraints and OR explicit alternatives before `find.py` takes 200 candidates. Apply the same rules on ranking failure. Check live status, unexpired `ends_at` and current bid or starting price again before display. Today the final read selects by ID. “Under” / פחות מ־ is strict, “up to” / עד inclusive. Display auction price only. Return at most five, with reasons tied to matching values.
- **Preferred** “automatic under ₪70,000, preferably hybrid” / “אוטומטית בפחות מ־70 אלף, עדיף היברידית” keeps eligible automatics with unknown hybrid status. Boost only proven hybrids. Disclose ignored unsupported preferences. For an unsupported requirement explain the gap and invite revision. For ambiguity ask one question in the request language, preserving other constraints. Relax one named condition only after explicit choice.

## Refresh and rollout options

1. **Recommended** classify deterministically at successful evaluation. Keep each label with its rule ID/version, source field values, evidence dates and input fingerprint. A model suggestion or card similarity cannot qualify a car. Recompute on changed inputs, corrected evidence or revised mappings. Invalidate affected profiles on registry reload, reconcile changed snapshots and seat facts before reuse, and withdraw obsolete labels. Keep price, auction state and elapsed age outside stored labels.
2. **Backfill** run the same classifier over existing listings into a pending version without replaying badge notifications or model calls. Recheck concurrent edits, report matched, excluded and unknown cases by rule and missing source, and compare paired eligibility before activation. Cover every searchable listing and require the active version on later publication. Retain the previous version for rollback where inputs still match.
3. **Alternative** compute simple predicates directly from authoritative fields before the candidate limit while profiles are rebuilt. This avoids stale labels but duplicates rule logic unless shared. Never rely on partial backfill or classify only the top results. Defer a rule if equivalent filtering or inventory coverage cannot be verified.
