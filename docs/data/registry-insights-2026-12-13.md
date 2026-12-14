# Israeli registry baseline · 13 December 2026

Direct measurements from Ministry of Transport CKAN, outside production. Neither checkout contained a complete registry copy. These are public-source counts, before any TurboBid drops or deduplication. No deployed database was queried. No vehicle identifiers or raw exports are retained here.

## Source check

The [resource IDs and field map](israel-vehicle-data.md) match listing-service's registry_sources. On 13 December the API reported the following non-estimated totals. Times are the source's last_modified clock values, with no zone inferred.

| Source | Modified | Rows | Unit |
|---|---|---:|---|
| [Active vehicles](https://data.gov.il/he/datasets/ministry_of_transport/private-and-commercial-vehicles) | 03:21:42 | 4,205,485 | private and light-commercial vehicle rows |
| [History 1](https://data.gov.il/he/datasets/ministry_of_transport/shinui_mivne/56063a99-8a3e-4ff4-912e-5966c0279bad) | 03:24:55 | 2,523,552 | mileage and changes |
| [History 2](https://data.gov.il/he/datasets/ministry_of_transport/shinui_mivne/bb2355dc-9ec7-4f06-9c3f-3344672171da) | 03:25:07 | 5,659,918 | ownership rows |
| [Open records](https://data.gov.il/api/3/action/resource_show?id=36bf1404-0be4-49d2-82dc-2f1ead4a8b93) | 03:20:26 | 126,734 | vehicle and campaign pairs |
| [Campaign catalogue](https://data.gov.il/api/3/action/resource_show?id=2c33523f-87aa-44ec-a736-edbb0a82975e) | 03:20:28 | 3,644 | catalogue rows |

History covers active private cars from 2017. Dividing those file sizes by the active count would misstate coverage. The loader also ingests model specifications, original list prices, status lists and licensed garages. None establishes current value, repair history, test defects or current mileage.

## National cross-check of the cohort rule

A separate sequential pass over the active resource took 253 seconds locally. The exact total and modification time were unchanged at the end. All 4,205,485 rows had distinct eligible plate keys. This pass models lookup eligibility with the source columns, before mileage, ownership and recall joins. It does not measure deployed coverage or loader performance.

| Eligibility on the same 13 December file | Groups reaching 30 | Cars addressable |
|---|---:|---:|
| Current make code, model code and year | 14,745 of 68,359 | 3,934,453 (93.56%) |
| Spec 060 commercial name, type, make code and aligned year | 5,674 of 14,318 | 3,887,924 (92.45%) |

The family rule reaches 180,016 cars previously below threshold, including 74 standard 2024 Q3s. It also withholds 226,545 previously covered cars, a net reduction of 46,529. This is the cost of requiring a known registration cohort and unambiguous mapping. Of all rows, 90 lacked a name or type and a further 231,787 lacked a usable registration month. Among valid months, none differed from manufacture year. A check of the first 1,000 results per year showed blank months for all 1,000 in each of 1999, 2005 and 2007, and 561/1,000 in 2008. Those ordered samples cannot estimate national rates. Older cars are particularly exposed to missing history.

The 5,674 families contain 3,919,006 vehicles before resolving variant keys. Across all eligible groups, 275 keys covering 31,972 cars map to multiple names or types. Suppression removes 31,082 of those cars from groups of 30 or more. Both standard Q3 and Sportback mapped cleanly in 2024. The source had 100 distinct colour strings, zero blanks but 23,628 explicit unknowns. Blank checks alone overstate colour support.

To reproduce, page the active file with the ADR 003 ordering and columns for plate, make/model codes, type, commercial name, year, registration month and colour. Check key uniqueness in memory, count variant/year groups, then apply RI-1, counting the set of family keys for each variant/year. Count vehicles in families of at least 30 whose variant maps to exactly one family. Intersect with the old below-30 keys for gains. Never export the plate keys.

## What a 2024 Q3 means

The Q3 text search returned 8,428 distinct vehicles across years and 647 for 2024. All 647 were type P, registered in 2024. The standard Q3 accounted for 239, Q3 SPORTBACK for 387, Q3 SPORTBACK E for 12, Q3 SBACK ETRON for eight and Q3 E-TRON for one. Exact-name filters confirmed 239 and 387 respectively. Standard Q3 spans 14 model codes under make 990. Only three reach 30 cars, covering 165/239. A 29-car version disappears from the existing panel. Registration ages spanned 24–35 calendar months in December.

| Exact commercial name | Active | Positive last-test km | Source zero | Blank | Missing history 1 | Raw positive median km |
|---|---:|---:|---:|---:|---:|---:|
| 2022 Q3 | 272 | 272 | 0 | 0 | 0 | 51,595 |
| 2023 Q3 | 208 | 192 | 14 | 2 | 0 | 33,028.5 |
| 2024 Q3 | 239 | 8 | 230 | 1 | 0 | withheld |
| 2024 Q3 SPORTBACK | 387 | 17 | 370 | 0 | 0 | withheld |

Only 8/239 standard 2024 Q3s had positive mileage. Seven of those eight carried a leasing marker, against 8/239 overall. Their arithmetic mean of 28,149 km (rounded) describes this selected subset. It cannot stand in for current km or a typical Q3. Of the 647 wider matches, 32 had positive readings, nine below 100 km and eight with missing or nonpositive age at the recorded test. The raw table above predates eligibility checks.

* Standard Q3 colours were ivory white 126/239 (52.7%), metallic black 75/239 and dark metallic grey 38/239. No colour missing. Sportback combines 105 metallic black and two black, and 56 dark metallic grey and 33 metallic grey. Keep silver separate.
* All 239 had timelines. 337 rows reduced to 315 distinct vehicle/start-month pairs, mean 1.32 and median one per car. 193 had one such month. 37 cars had dealer entries and 15 had different holder types in a single month. The loader keeps one row per plate/month, losing within-month ordering. Counting raw joined rows would inflate 239 to 337 and overweight transferred cars. Report periods only.
* An independent scan of all 126,734 open pairs found 112,698 distinct vehicles and 1,949 distinct campaign IDs, with 123,660 safety rows and 3,074 technical service rows. No open match for any of the 8,428 Q3 search results. The file cannot reveal completed work or lifetime incidence.
* Across years, 6,486/8,428 matched mileage, 4,539 positive, 1,930 zero, 17 blank and 1,942 unmatched. All 1,940 pre-2017 matches lacked both histories. Three readings exceeded 500,000 km, with a maximum of 1,479,552. These warrant robust statistics, not automatic fraud labels. 16,506 ownership rows included 1,957 repeated vehicle/month keys. A raw left join would yield 18,448 rows. The search is a case study, not a national mileage estimate.

## Repeat the measurement

1. Read resource_show and datastore_search with limit 0 and total_estimation_threshold 100000000 for the five resources. Reject estimated totals. Use the honest client and sequential pages in ADR 003.
2. On vehicles use q=Q3, limit 32000. Verify returned count, uniqueness and the commercial-name distribution. Check exact kinuy_mishari and shnat_yitzur filters separately. Use year of manufacture and compare the year part of moed_aliya_lakvish. A text search can miss aliases and match unrelated fields.
3. In memory, query history 1, history 2 and open records by arrays of up to 300 exact plate keys per year via filters. Use uppercase MISPAR_RECHEV for open records. Verify totals and exact membership. Assert at most one history 1 row per car. Group ownership by car and month before joining. Count open vehicles and campaign IDs separately, checking against the complete open file in four pages ordered by _id. Discard keys. Keep aggregate results only.
4. Compare with a successful local loader publication using spec 060. The code at main commit 11972d2 grouped by variant and manufacture year, applied 30 only to total cars and rebuilt even after partial runs. Its statistics cannot be equated to the filtered source results. The public API changes daily. Exact replay of a past day requires retained dated aggregates or a private snapshot. There is no measured day-over-day change in this one observation.
