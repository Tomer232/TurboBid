# Israeli vehicle data: datasets, fields and measured cases

Reference for every spec that touches the registry. Verified live against data.gov.il on 1 Dec 2026, from a browser in Israel. No API key or login is needed. Not yet verified from the course EC2 instance (requirement G-14).

## Access

The datastore API. The product loads every dataset through it in pages of 32,000 rows (G-4, ADR 003); the full CSV files are refused to our client (HTTP 403):

`GET https://data.gov.il/api/3/action/datastore_search?resource_id=<id>&filters=<url-encoded JSON>&limit=N`

Response shape: `{ success, result: { total, fields, records: [...] } }`. Filter values sent as strings work on numeric columns. Each resource also has a full CSV file; all were refreshed the same night at about 03:30.

## Datasets

| Purpose | resource_id | Rows | CSV | Key fields |
|---|---|---|---|---|
| Vehicles: active private and light commercial | 053cea08-09bc-40ec-8f7a-156f0677aff3 | 4,207,992 | 881 MB | mispar_rechev (plate), tozeret_cd, tozeret_nm, degem_cd, degem_nm, sug_degem, kinuy_mishari, ramat_gimur, shnat_yitzur, tzeva_rechev, sug_delek_nm, baalut, misgeret (VIN), mivchan_acharon_dt, tokef_dt, moed_aliya_lakvish (yyyy-M), zmig_kidmi, zmig_ahori, degem_manoa |
| Mileage and change flags (cars on the road since 2017) | 56063a99-8a3e-4ff4-912e-5966c0279bad | 2,522,306 | 169 MB | mispar_rechev, kilometer_test_aharon, mispar_manoa, rishum_rishon_dt, mkoriut_nm (original use), shinui_mivne_ind, gapam_ind, shnui_zeva_ind, shinui_zmig_ind |
| Ownership timeline (since 2017) | bb2355dc-9ec7-4f06-9c3f-3344672171da | 5,639,681 | 181 MB | mispar_rechev, baalut_dt (YYYYMM), baalut (owner type). One row per owner period |
| Open recalls per car | 36bf1404-0be4-49d2-82dc-2f1ead4a8b93 | 124,270 | 29 MB | MISPAR_RECHEV (uppercase), RECALL_ID, SUG_RECALL, SUG_TAKALA, TEUR_TAKALA, TAARICH_PTICHA (yyyy-MM-dd) |
| Recall campaign catalog | 2c33523f-87aa-44ec-a736-edbb0a82975e | 3,671 | small | RECALL_ID, TOZAR_TEUR, DEGEM, SHNAT_RECALL, BUILD_BEGIN_A, BUILD_END_A, OFEN_TIKUN (the fix), YEVUAN_TEUR, TELEPHONE, WEBSITE |
| Model spec sheet (95 fields) | 142afde2-6228-49f9-8a29-9b6c3a0cbe40 | 102,784 | 54 MB | tozeret_cd, degem_cd, shnat_yitzur, koah_sus, nefah_manoa, automatic_ind, mispar_kariot_avir, safety-system flags, merkav, mishkal_kolel, technologiat_hanaa_nm |
| Importer list price when new | 39f455bf-6db0-4926-859d-017f34eacbcb | 102,784 | 12 MB | tozeret_cd, degem_cd, shnat_yitzur, mehir (NIS), shem_yevuan |
| Personal imports | 03adc637-b6fe-402b-9937-7c3d3afc9140 | 27,414 | 5 MB | mispar_rechev |
| Inactive, with model code | f6efe89a-fb3d-43a4-bb61-9bf12a9b9099 | 614,032 | 133 MB | same fields as vehicles, including last test and validity dates |
| Inactive, without model code | 6f6acd03-f351-4a8f-8ecf-df792f4f573a | 1,442,314 | not measured | mispar_rechev |
| Final cancellation | 851ecab1-0622-4dbe-a6c7-f950cf82abf9 | 1,239,221 | 339 MB | mispar_rechev |
| Public vehicles (taxis, buses) | cf29862d-ca25-4691-84f6-1be60dcb4a1e | 66,322 | not measured | mispar_rechev |
| Motorcycles | bf9df4e2-d90d-4c0a-a400-19e15af8e95f | 194,681 | not measured | mispar_rechev |
| Heavy trucks (over 3.5 t and vehicles without a model code, so it includes trailers) | cd3acc5c-03c3-4c89-9c54-d40f93c0d790 | 425,962 | not measured | mispar_rechev |

All ids were read from the dataset pages on 2 Dec 2026. Two more findings from that day:

- **Licensed garages** exists: `bb68386a-a331-4bbc-b668-bba2766d517d`, 13,943 rows, one row per garage and trade. It is loaded as one row per licence number (G-12).
- The vehicles dataset has a second resource, `0866573c-40cd-4ca8-91d2-9dd2d7a492e5`, with tyre codes and tow-hook data. It holds no extra cars and is not loaded.

Core set (vehicles, mileage, ownership, recalls, specs, prices): about 1.3 GB of CSV. With inactive and cancelled: about 1.8 GB.

## Joins

- A car joins to its model spec row and its list price row on three keys: `tozeret_cd` + `degem_cd` + `shnat_yitzur`. `sug_degem` (values P and M) is needed as a fourth key when a model code exists in both.
- An open recall joins to the campaign catalog on `RECALL_ID` for the fix and the importer contact.

## Rules the code must implement

1. **Zero mileage means "never tested".** A car in its first years has `kilometer_test_aharon = 0` and `mivchan_acharon_dt` equal to its registration date. 751,510 of 2,522,306 cars (30%) are in this state. Treat it as no reading, never as 0 km.
2. **Ownership search** in the per-row API answers only full-text `q`, and results must be filtered to the exact plate. Not relevant to bulk loading, but relevant to any verification script.
3. **The recall plate field is uppercase** (`MISPAR_RECHEV`); the other datasets use lowercase.
4. **Lookup order:** vehicles first, then personal imports and the out-of-scope classes, then inactive and cancelled.
5. **Read the validity date, never compute it.** `tokef_dt` follows the registration anniversary, not the test date, and the first-test interval is not a fixed three years.
6. **Cars first registered before 2017 have no mileage or ownership rows.**
7. **The VIN is not always 17 clean characters.** One 2013 car has 18 with a dash. Normalise before comparing.
8. **Leave out the disabled parking permit dataset.** It describes the owner, not the car.
9. The per-row API's `distinct=true` option returned incomplete value lists. Count with filters or scan the CSV.
10. The test's findings (pass, fail, defects) are not published anywhere. Only the test date, the validity date and the mileage reading exist.

## Lookup outcomes

| # | Where the plate is found | Outcome code | Behaviour |
|---|---|---|---|
| 1 | Vehicles | `ok` | Normal listing flow |
| 2 | Personal imports only | `ok_personal_import` | Listable. No model code, so no spec or price join |
| 3 | Motorcycles, trucks or public vehicles | `vehicle_class_not_supported` | Rejected |
| 4 | Inactive | `vehicle_inactive` | Rejected: off the road |
| 5 | Final cancellation | `vehicle_cancelled` | Rejected: scrapped or permanently cancelled |
| 6 | Nowhere | `plate_not_found` | Rejected: ask the seller to re-enter |

## Value sets

**Current owner type** (`baalut`, vehicles)

| Value | Enum | Count |
|---|---|---|
| פרטי | private | 3,603,083 |
| ליסינג | leasing | 302,127 |
| חברה | company | 185,993 |
| סוחר | dealer | 74,291 |
| השכרה | rental | 42,896 |

**Owner type in the ownership timeline:** פרטי (private), חברה (company), החכר (leasing), סוחר (dealer). Leasing is spelled "ליסינג" in vehicles and "החכר" here: map both to `leasing`.

**Original use** (`mkoriut_nm`, mileage dataset). Blank for ordinary cars.

| Value | Enum | Count |
|---|---|---|
| החכר | leasing | 698,348 |
| השכרה | rental | 97,674 |
| ביס לנהיגה" | driving_school | 8,249 |
| יבוא אישי-משומש | personal_import_used | 8,051 |
| מדינת ישראל | state_fleet | 3,546 |
| סיור ותיור | tourism | 656 |

The driving-school value contains a stray quote character in the data. Match it loosely.

Five more values turned up in a full read on 2 Dec 2026, 2,836 rows together (0.1%). They load as `other` (G-7) and are logged; no enum value was added for them: יבוא אישי (1,181), החכר-השכרה (917), דפלומטי (609), משומש מיבואן (111), יבואן אבטפוס (16).

**Fuel** (`sug_delek_nm`, vehicles)

| Value | Enum | Count |
|---|---|---|
| בנזין | petrol | 3,382,307 |
| דיזל | diesel | 381,687 |
| חשמל | electric | 253,765 |
| חשמל/בנזין | hybrid_petrol | 173,104 |
| חשמל/דיזל | hybrid_diesel | 1,083 |

Plus a small LPG group. Hybrids are not always marked here (a 2018 hybrid can show as petrol); the spec sheet field `technologiat_hanaa_nm` says what the car is: "הנעה רגילה" (conventional), "היברידי רגיל" (a hybrid that does not plug in; the 2018 Kia Niro, read 9 Dec 2026) "PLUG IN" or "רכב חשמלי" (electric). Counts over the 102,928 records on 9 Dec 2026: 77,534 conventional, 8,603 plug-in, 8,442 electric, 8,349 hybrid. Spec 036 uses it.

**Body type** (`merkav`, model spec sheet). Every value in a full read of the 102,848 rows through the datastore API on 6 Dec 2026, mapped to the `body_type` filter of spec 015 (F-2, `listing.registry_body_types`). A value not in this table maps to `other` and is logged once per load with its count; a blank one is no body type.

| Value | Body type | Rows |
|---|---|---|
| פנאי-שטח | suv | 35,888 |
| סדאן | sedan | 21,888 |
| הצ'בק | hatchback | 18,189 |
| קופה | coupe | 5,379 |
| קומבי | van | 3,900 |
| קבריולט | convertible | 3,249 |
| MPV | mpv | 3,176 |
| (blank) | none | 2,888 |
| סטיישן | station | 2,633 |
| תא כפול | pickup | 1,604 |
| משא אחוד | van | 1,418 |
| סגור/משלוח | van | 1,113 |
| ואן/נוסעים | van | 1,048 |
| תא בודד | pickup | 287 |
| שדה | suv | 188 |

Hatchback is spelled הצ'בק in the data, not האצ'בק. קומבי is the windowed version of a panel van (Caddy, Berlingo), and משא אחוד, סגור/משלוח and ואן/נוסעים are cargo or passenger vans, so all four are `van`. תא כפול and תא בודד are double- and single-cab pickups. שדה is an off-roader.

**Seat count** (`mispar_moshavim`, model spec sheet, kept in `model_specs.extra`). 5 seats in 72,694 rows; 0 in 2,840 rows, which reads as unknown.

**Change flags** (mileage dataset, 2.52M cars)

| Flag | Meaning | Cars with 1 |
|---|---|---|
| shinui_mivne_ind | structural change registered | 24,684 |
| shinui_zmig_ind | tyre size changed | 17,990 |
| shnui_zeva_ind | colour changed | 5,641 |
| gapam_ind | LPG system added | 1,732 |

**Recalls**

- Types (`SUG_RECALL`): "תקלה סידרתית בטיחותית" (serial safety defect) and "קמפיין שרות טכני" (technical service campaign). Only the first can make a badge red.
- Categories (`SUG_TAKALA`): brakes, airbags, seat belts, steering and suspension, engine, body and chassis, electrics and air conditioning, accessories, other.

## Test cars

Real plates used for manual verification are not kept in this public repo. Automated tests use made-up rows.
