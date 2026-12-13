# What a buyer can learn from the Israeli fleet

Ministry of Transport snapshot measured 13 December 2026. This is an analysis of public inputs. TurboBid's deployed database was not inspected. All figures below count active vehicles on that date unless a source file is explicitly named. A car can leave the active registry, so older cohorts reflect survival. A single snapshot cannot show actual sales, depreciation, repairs, or transitions between days.

## 1. The same odometer reading can tell different stories

Only compare mileage measured at the same point in a car's life. For each row below, take one exact 2022 make/model code and trim, last test from 13 December 2025 through 13 December 2026, 46–49 calendar months after registration, positive km. Split by original use. Unmarked means the source field was blank. It does not certify lifelong private ownership.

| Variant | Unmarked median km (n) | Leasing median km (n) | Rental median km (n) |
|---|---:|---:|---:|
| Mazda 2 Dynamic | 44,919 (2,184) | 70,484 (2,138) | 90,154 (877) |
| Kia Picanto LX | 47,417 (2,060) | 57,404 (2,807) | 81,581 (1,829) |
| Hyundai i10 Prime | 44,067 (789) | 55,870 (607) | 78,800 (211) |
| Mitsubishi Space Star Supreme | 42,482 (1,561) | 58,691 (430) | 77,723 (436) |

At 60,000 km, 1,547/2,184 unmarked Mazda 2s were at or below that reading, compared with 797/2,138 leased and 66/877 rental. A single model average would bury this distinction. The distributions overlap and these are associations. For Corolla HSD SDN Sun, unmarked cars actually had a higher median (123,954 km, 240) than leased cars (96,451 km, 2,990). Only 60 of the 240 unmarked cars were currently private.

For a buyer, show the middle half and the observation age. For the Mazda, that range ran from 28,960 to 63,295 km for unmarked cars and 77,976 to 101,828 for rentals. A seller's current odometer reading belongs on its own line with its own evidence.

### Why a large sample can still mislead

In the 2024 passenger cohort, 260,403/264,104 vehicles matched history. Of the matched vehicles 87,076 carried a lease or rental marker, but they supplied 84,951 of 87,560 usable readings. Among blank original-use rows, just 2,414/172,279 qualified. The [Ministry's test schedule](https://www.gov.il/he/service/car_licence_renewal) gives new lease and rental cars a shorter initial exemption, which helps explain the selection.

For 2024 Picanto, 3,075/5,251 qualified, yet 3,042/3,075 were marked versus 3,164/5,251 in the group. For 2024 Kamiq FL, all 1,287 qualifying readings came from marked vehicles out of 2,532 cars, only 1,322 marked. Of 381 make-code/name passenger groups with 30 or more cars from 2024, 36 passed 30 readings and 50% coverage. Marked vehicles were overrepresented by at least 20 percentage points in 25 of those 36 groups (39,828 cars). This motivated the additional guard in [060](../specs/060-registry-insights.md). No threshold eliminates every bias.

## 2. Current holder, original use and ownership history answer different questions

Among 220,570 currently privately held 2022 passenger cars with matched history, 53,207 (24.1%) carried an original leasing or rental marker. That included 3,529/4,522 Ioniq Hybrid, 3,265/4,411 Corolla HSD SDN and 3,014/5,895 Mazda 2. An additional 6, 381 and 0 currently private cars respectively lacked matched history. Check the specific record before drawing a conclusion about an individual car.

The full ownership file has 5,659,918 rows for 2,523,552 cars. Grouping by car and start month leaves 5,104,868 periods. For 331,652 cars, different holder types appear within the same month. The loader keeps one row per month, so raw dealer counts cannot always be reproduced from its current table. Among 247,434 passenger cars from 2022 with history, 65,119 had three or more months with a new period. Only counting months containing a non-dealer entry would take 39,345 of them down to two or fewer. That is a sensitivity check, not a rule for calculating legal hand.

## 3. A registered change needs a specific label

Across all 2,523,552 history rows, the general change flag equalled the logical OR of the tyre-size, colour and LPG flags with zero mismatches or null flags. Of 24,831 positive rows, 17,413 had only tyre size, 5,042 only colour, 1,694 only LPG and 682 multiple flags. The loader names the general indicator structural_change. The existing finding can display “Structural change or LPG system registered”. A clearer description would state the actual recorded change once. These fields cannot establish chassis damage or accident history. This analysis leaves badge rules unchanged.

## 4. Resolve equipment by the car's precise registry key

* For the 2022 Kia Sportage Urban, six registry variants share the trim name. 2,204/3,242 show blind-spot detection and 1,038 do not. The importer list prices span ₪150,900–174,900. For the 2022 Octavia Ambition, 558/1,862 have that feature across 17 variants.
* Across 3,473 brand/name/year/trim groups with at least 100 cars and known specifications from 2017–2026, 144 groups had at least 30 cars on each side of a blind-spot or adaptive-cruise split. Those groups contain 123,297 cars. A precise lookup avoids promising equipment on the strength of a trim name.
* For a 2022 car with at least seven seats, adaptive cruise and blind-spot detection, 2,922/2,927 Outlanders, 2,266/2,269 Sorentos and 457/3,396 Kodiaq FLs meet all three conditions. These counts describe registered specifications, not listings currently for sale or proof that systems work.
* Among 547,878 passenger cars from 2017–2026 classified as non-plug-in hybrids by the specification sheet, 547,317 are labelled petrol in the fuel column. The existing drive-technology join matters. A 2022 Kona name search mixes 2,672 conventional cars and 763 battery electrics.

## 5. A different family-car market

Compare January–October first registrations in each manufacture year. Use passenger type P and the drive technology in the specification sheet. Unknowns remain in the overall denominator. The last column uses only known seven-plus seaters.

| Year | Active cars | Missing specifications | SUV | Battery electric | Plug-in hybrid | Non-plug-in hybrid | Plug-ins among 7+ seaters |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2022 | 223,029 | 8 | 48.6% | 7.6% | 5.9% | 19.9% | 189/18,254 |
| 2023 | 243,147 | 14 | 53.1% | 17.8% | 6.4% | 17.4% | 178/22,519 |
| 2024 | 236,966 | 149 | 55.8% | 25.0% | 2.7% | 22.3% | 249/17,824 |
| 2025 | 258,804 | 107 | 63.9% | 20.2% | 11.5% | 28.0% | 5,504/22,994 |
| 2026 | 278,836 | 0 | 75.7% | 13.1% | 25.2% | 34.0% | 22,179/35,743 |

The Jaecoo 8 PHEV (8,142), Chery Tiggo 8 Pro PHEV (7,253) and MG S9 (5,297) account for 20,692 of the 22,179 seven-plus seat plug-ins in the 2026 window. A buyer searching by seats and charging preference would surface these options without having to know those model names.

## 6. Open recall matches and daily changes

Only 18,716 of 112,698 distinct vehicles on the open file joined to this active vehicle file. Reasons for unmatched records are unknown. Of those matched, 496 have multiple open records. The 2024 Corolla Cross has 1,148 records for 1,147/6,806 active vehicles across six campaign IDs. The 2025 MG3 has 477/3,134 across one campaign. Compare on the date of the file. Avoid a reliability ranking. The records do not describe lifetime failures, completed campaigns or any particular car without its own match.

On future successful loads, separate new and disappeared matches on continuously observed cars from vehicles entering or leaving the active file. A disappeared match is not confirmed repair. Report count and coverage changes alongside every shift in median. Two credible readings for the same vehicle on different test dates would enable distance between tests. Use elapsed time, flag reversals for review and never treat a correction as proven tampering. None of those longitudinal changes has been measured from this single snapshot.

## Data and reproducibility

Read the six [Ministry resources](israel-vehicle-data.md) sequentially through the public datastore API in 32,000-row CSV pages ordered by source row ID. Checked exact totals and unchanged modification timestamps on 13 December 2026. Temporary join keys were salted and discarded. The [active resource](https://data.gov.il/he/datasets/ministry_of_transport/private-and-commercial-vehicles) held 4,205,485 distinct cars including 4,029,023 type P. [Specifications](https://data.gov.il/he/datasets/ministry_of_transport/degem-rechev-wltp/142afde2-6228-49f9-8a29-9b6c3a0cbe40) and [importer prices](https://data.gov.il/he/datasets/ministry_of_transport/mehir_yevuan) each held 103,013 unique make/model/year/type keys. Each matched 4,204,205 vehicles. Dropping the type would create two specification matches for 58,868 vehicles. The price field represents importer list price when new. Actual sale prices, depreciation and running costs are unavailable here.

[Mileage and ownership](https://data.gov.il/he/datasets/ministry_of_transport/shinui_mivne) each matched 2,514,065 active vehicles. Among matched mileage records, 748,363 had no-test zero, 7,936 were blank and 1,757,766 were positive. Of the positives, 1,744,359 were dated after the registration month and no later than the snapshot date. Group history by vehicle before joining. Count distinct vehicles and distinct campaigns separately in the [open file](https://data.gov.il/he/datasets/ministry_of_transport/hagbalat_recall). The raw file had 126,734 pairs. Category counts can overlap.

The model export pools identical uppercased commercial names under TurboBid's English brand mapping across production-country codes, matching manufacture and registration years from 2017–2026, type P and at least 100 cars. It does not merge alternate spellings. This is broader than the production proposal's exact make-code grouping. Fields ending in cars and feature columns are counts. Use matched history for original-use rates, currently private with history for prior-use markers, timeline coverage for ownership, matched specifications for equipment and all group cars for open matches. Median mileage and quartiles require 30 readings, 50% coverage and an absolute fleet-marker gap under 20 points. The exact-variant export instead uses the 46–49 month window above and at least 100 observations per marked or unmarked subgroup. Quartiles use linear interpolation. Separate snapshots of the same car were not available.
