# Free vehicle data for TurboBid

Research snapshot, 13 December 2026. No account, trial, paid call or production connection was used. This inventory adds no loader, provider or scheduled job. Measurements use public aggregates. No vehicle identifiers were retained.

## Public datasets tested without credentials

The Ministry resources below responded to the [government datastore API](https://data.gov.il/api/3/action/datastore_search). Check the resource licence and attribution before publishing. The catalogue marks the first two resources Other (Open) and the charging and dealer resources Creative Commons Attribution.

| Source | What the query returned | Product use and limits |
|---|---|---|
| [Supplementary vehicle file](https://data.gov.il/he/datasets/ministry_of_transport/private-and-commercial-vehicles/0866573c-40cd-4ca8-91d2-9dd2d7a492e5) | 4,205,485 rows, modified 13 Dec. Tyre speed and load codes, tow hitch type. | Show an unusual registered feature and prompt the seller to photograph it. Check current fitment separately. |
| [New registrations by month and variant](https://data.gov.il/he/datasets/ministry_of_transport/amount_monthly_closures_vehicles/602ac32d-19c0-4b41-88e0-e3ce8a7e80b7) | 248,123 aggregate rows, modified 3 Dec. Latest month November 2026. | Separate original registration volume from today's active fleet. First registrations cannot establish used sales, buyer demand or why a vehicle left the registry. |
| [Public charging sites](https://data.gov.il/he/datasets/ministry_of_transport/agg_charge_stations) | CSV resource 528482f2-d410-4d62-8b17-566ab23a1c52. 2,261 rows. 578 report at least one fast charger. Counts sum to 1,600 fast and 6,860 slow. | Operator and address can inform a local shortlist. The file was last modified 19 March 2026. It cannot establish availability today. |
| [Supervised vehicle traders](https://data.gov.il/he/datasets/ministry_of_transport/socharim) | 11,007 directory rows, modified 13 Dec. Resource eb74ad8c-ffcd-43bb-949c-2244fc8a8651. | Let a user look up a dealer. Avoid automatic identity or trust claims from a similar name. |
| [CBS used-car index, series 140705](https://api.cbs.gov.il/index/data/price?id=140705&format=json&download=false&last=13) | Anonymous JSON response. October 2026 was the latest observation, 100.8 on a 2024 average of 100. | Add national context only. The same catalogue has 140704 new cars, 140710 fees, 140720 insurance, 140690 fuel and charging, and 140725 repairs and spares. These are indices, not quotes for a car. |

**Reproduction.** Read resource modification dates and request exact totals. Filter the [active file](https://data.gov.il/he/datasets/ministry_of_transport/private-and-commercial-vehicles) to passenger type P, make code 990, exact commercial name Q3, manufacture year 2024. The 239 unique keys all joined exactly once to the supplement and all model codes matched. The tow-hitch field recorded 236 without, two removable and one fixed. Discard the keys after joining. For monthly totals use the same make, type and name, select registration months 202401–202412 and sum car_num. Result was 241 registrations. The month table has no manufacture year. These two figures alone cannot establish attrition.

## Free public references

* [Ministry weighted used-car calculator](https://carlistprice.mot.gov.il/) uses voluntary seller reports and a statistical model. It disclaims verification. No free bulk transaction export was established.
* [BidCenter auction archive](https://www.bidcenter.co.il/auction-results) listed 196 sold entries. Count only rows explicitly labelled נמכר ב for closing prices. There were 37, including 35 with mileage. 151 showed מחיר פתיחה and eight showed no amount. These are archive entries. Unique vehicles, payment completion, condition, fees and representativeness of private auctions were not established.
* [Autodata](https://autodata.report/mechiron) publishes asking-price quartiles by model year and mileage splits. [Terms](https://autodata.report/terms) restrict use to personal research and prohibit scraping and systematic copying. [Carzone](https://www.carzone.co.il/Hyundai/i10/2020) displays historical averages of advertised prices by version. Its [terms](https://www.carzone.co.il/terms) restrict collection and republication. Use these to assess research questions, not as a daily feed.
* [Shukshuk](https://shukshuk.co.il/he/vehicles/prices/hyundai/i10) shows sample size and mileage alongside prices. Its 2020 i10 row had only nine cars. [Dili](https://dili.co.il/cars/prices) models asking prices by mileage and hand. [Autolyze](https://autolyze.co.il/data-sources) describes cross-site ad histories. Neither the independence of overlapping ad sources nor unrestricted reuse was established.
* [Official fee schedule](https://www.gov.il/he/pages/car_fees_2026) and [historical fuel prices](https://www.gov.il/he/pages/fuel_price_historycal) can support running-cost scenarios. Join the fee group from the existing model sheet and use the applicable year, additions and exemptions. Separate a user's driving assumptions from measured costs.
* [UK DVSA anonymised MOT extracts](https://open.data.dvsa.gov.uk/mot-anonymised/index.html) provide test outcomes and failure reasons by make, model and mileage through 2025. Use only as explicitly UK evidence to inspire inspection questions. Generations, climate, local equipment and test rules differ.

## Recommendation

Start with the supplementary file for an immediately demonstrable seller insight and the monthly file for registration context. For price, preserve the distinction between a market index, advertised price, opening bid, closing bid and completed transaction. No verified free Israel-wide bulk feed of comparable used-car transactions emerged from this search. Keep marketplace integrations on hold pending source rights and measured coverage.
