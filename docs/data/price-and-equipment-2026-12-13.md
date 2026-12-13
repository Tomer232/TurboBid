# What a seller can defend and a buyer can check

13 December 2026. Research for the next comparison after spec 060. No changes to the production pricing hold in requirements §10. Public sources and local aggregates only. Example inputs are hypothetical.

## The same price can look high or low

The [AMOTORS Picanto page](https://amotors.co.il/prices/kia/picanto/2021/lx-1-2-84-65f568) in the retrieved 5 November 2026 snapshot reports ₪57,900 for the 2021 model year (245 priced ads) and ₪52,397 for the automatic 1.2 LX with 84 hp (155 of 163 ads priced). At ₪57,000 the seller would be ₪900 below the whole model-year median and ₪4,603 above the LX median. The source reports that 66% of LX ads were from dealers and 19% had price reductions. Neither percentage tells us the final sale price. The same page gives ₪65,000 for GT Line (53 priced ads). The observed trim gap of ₪12,603 does not establish what a GT Line badge adds to the same car.

The [AMOTORS i10 Prime page](https://amotors.co.il/prices/hyundai/i10/2020/prime-1-2-84-adf081) on 5 November 2026 reports ₪52,000 for 64 priced records out of 66, 27% dealers, for the 84 hp automatic. Its whole 2020 cohort has a ₪52,300 median across 95 priced records. The [Yad2 2020 i10 guide](https://www.yad2.co.il/price-list/feed?manufacturer=21&max-year=2020&min-year=2020&model=10272) separately showed ₪52,100 for the 84 hp Prime and ₪45,400 for the 87 hp Prime. Keep the power and generation in the match even when the trim and rounded displacement agree.

The [Yad2 Q3 guide](https://www.yad2.co.il/price-list/feed?manufacturer=1&min-year=2024&model=10012) displayed used guide references of ₪204,600 for the 190 hp 4×4 S Line and ₪199,100 for the 150 hp Advanced Comfort. These are undated page observations and name-based matches. The corresponding registry examples 321 and 326 had a ₪25,600 gap at list when new. The difference between guide entries is ₪5,500. A guide cannot measure the actual depreciation of either car. No comparable Q3 selling-price sample was established.

These changing external pages were read for research. TurboBid does not ingest them. Pages and search snippets can show different snapshots. Use the same dated page for each paired comparison and never treat a later scrape as a replay. Price summaries lack individual ad mileage, seller mix controls, condition and verified deals. A published median cannot supply a prediction interval or a shekel adjustment per kilometre. The Ministry's [public weighted price service](https://carlistprice.mot.gov.il/) uses voluntary, unverified reports. Its coverage, permitted reuse and availability for routine ingestion still need verification.

## Mileage measured at the same age

Use the [active vehicle file](https://data.gov.il/he/datasets/ministry_of_transport/private-and-commercial-vehicles) and [last-test history](https://data.gov.il/he/datasets/ministry_of_transport/shinui_mivne). Pull exact commercial names I10 in 2020 and PICANTO in 2021. Verify unique active keys, passenger type P and registration year. Match mileage in memory in batches of 280, checking that all returned keys are in the requested set and appear at most once. Discard identifiers. Require positive kilometres at a test after the registration month and no later than 13 December 2026.

| Model | Active | History missing / blank km / no test | Valid | Mean km | Median km | Middle half km |
|---|---:|---:|---:|---:|---:|---:|
| i10 | 3,536 | 2 / 8 / 2 | 3,524 | 66,965 | 62,925 | 43,747–85,449 |
| Picanto | 11,066 | 1 / 47 / 12 | 11,006 | 70,781 | 66,993 | 43,830–91,118 |

The Picanto file includes 13 valid-by-date readings above 300,000 km and a maximum of 7,107,115 km. Do not infer fraud. A 65,000 km i10 falls below the arithmetic mean and above the median. Use the distribution and call the middle half typical. Avoid implying a few kilometres above the median is a problem.

For the closer comparison, use tests from 13 December 2025 to 13 December 2026 inclusive. The month difference from first registration must be 70–73 for the i10 and 58–61 for the Picanto. This leaves 3,027 and 9,275 observations respectively before variant and use filters. Group by exact make and model code, trim and original-use field. Unmarked means blank in a matched row. Some other original uses are outside the displayed groups. Quartiles interpolate linearly. Round at display.

| Variant | Use | Eligible / matched histories | Median km | Middle half km | Below / above 65,000 |
|---|---|---:|---:|---:|---:|
| 845/74 i10 Prime | Unmarked | 1,203 / 1,394 | 61,883 | 42,418–84,310 | 651 / 552 |
| 845/74 i10 Prime | Lease | 484 / 578 | 72,892 | 54,878–91,693 | 187 / 297 |
| 885/537 Picanto LX | Unmarked | 1,261 / 1,495 | 56,522 | 38,444–78,032 | 780 / 481 |
| 885/537 Picanto LX | Lease | 1,314 / 1,510 | 72,884 | 54,252–89,038 | 502 / 812 |
| 885/537 Picanto LX | Rental | 858 / 1,068 | 95,589 | 82,029–111,664 | 55 / 803 |
| 885/520 Picanto GT Line | Unmarked | 739 / 902 | 54,134 | 37,601–71,230 | 502 / 237 |

Across all original uses the LX 537 median was 74,136 km (3,462 readings) and GT Line 520 was 54,134 (739). Restrict both to unmarked cars and the 20,002 km gap becomes 2,388. Of 4,103 LX histories, 1,510 were lease-marked and 1,068 rental-marked. All 902 GT Line histories were unmarked. This is a selection effect worth surfacing. Do not attribute it to a trim or apply these differences to ad prices.

## What the trim buys

Use exact four-key matches on make code, model code, year and type to the [specification sheet](https://data.gov.il/he/datasets/ministry_of_transport/degem-rechev-wltp/142afde2-6228-49f9-8a29-9b6c3a0cbe40) and [importer list prices](https://data.gov.il/he/datasets/ministry_of_transport/mehir_yevuan). Query by active codes to avoid losing aliases. Confirm one source row per key. Weight by active vehicles, with one vote per car. Compare the 18 flags already mapped in listing-service registry_sources.SAFETY_FLAGS. Check the individual feature denominators. Unknown is distinct from absent. The model sheet does not enumerate every factory option, retrofit or current operating condition.

* The standard 2024 Audi Q3 had 239 cars across 14 codes, seven literal trim strings and six observed profiles on the 18 flags. Four flags varied. Adaptive cruise was present on 144, blind-spot detection on 189, reversing camera on 238 and belt sensors on four. Each of these four fields was populated for every car. Check field definitions before marketing belt sensors. A surprisingly low reported rate warrants caution.
* 139 had both adaptive cruise and blind-spot detection, 50 only the latter, five only the former and 45 neither. Standard Q3 321 (75 cars, ₪312,700, 190 hp) had both. Q3 326 (46 cars, ₪287,100, 150 hp) had blind-spot detection alone of those two. Q3 250 (44 cars, ₪290,400, 150 hp) had neither. Across all 18 flags, 326 adds blind-spot detection over 250 without losing a flag. Count only the difference the buyer cares about.
* In selected 2024 passenger alternatives, both features occurred on 69/229 BMW X1 sDrive18i and 256/336 Volvo XC40 B4 cars. The separate Q3 Sportback had 197/387. Neither of the two feature fields was missing in these groups. These are named comparisons, not a market-wide ranking.
* Picanto LX 537 and GT Line 520 both use 1,197 cc engines, have seven airbags, and match on all 18 flags. Their importer prices were ₪84,500 and ₪84,900. LX 479 (2,804 cars, 1,248 cc, 84 hp) lacked the reversing camera and lane keeping shown on LX 537 (4,103 cars, also 84 hp). Other LX codes also exist. Compare the exact code. The 84 hp i10 Prime 74, Inspire 75 and Supreme 73 variants also match each other on all 18 flags.

The four Ministry resources retained the same last-modified timestamps across the queries on 13 December 2026. The loader's daily data date, seller observation date and market reference date are three different clocks.

## Suggested product behaviour

1. Show a seller which claims are unusual, which are common and which need a photo or service record. Let a buyer pick must-have features. Report the actual intersection of the flags and name the missing features. Show same-year alternatives separately from the car's own cohort.
2. Use the car's dated test reading by default. For a current seller reading, require a date and a comparable age window. Label the source, handle missing or conflicting readings, and avoid extrapolation. Keep the coverage and bias safeguards from 060. Offer a comparison against the car's prior verified test when both dates are usable. Two observations show distance since that test, not lifelong usage.
3. Separate original list, advertised market, external guide, winning bid and verified completed sale. Keep the reserve private. When TurboBid has enough auctions, measure distinct bidders and the proportion reaching reserve by starting-price band, retaining auctions with no bids or unmet reserves. A close with a winner does not prove payment. Test on later dates, deduplicate relistings and show error and coverage before predicting outcomes.
4. Generate explanations from a deterministic comparison record with sources, dates, counts and missingness. Use the AI for phrasing and questions. No invented premiums, broad quality grades, badge changes or inferred details about a particular car.
