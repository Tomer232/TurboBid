# Spec 014: the registry copy

## 1. Goal

listing-service keeps its own copy of the Ministry of Transport vehicle data, refreshed every night, and answers every plate lookup from it. After this spec a seller can type any Israeli plate and get the right one of six outcomes and, for a listable car, the full car card. No user request ever calls data.gov.il.

Implements `docs/spec.md` sections 3 (step 1), 5 (plate lookup, registry) and 6 (`registry_*`). Requirements: G-1 to G-14, L-3, L-14, NF-5, NF-39. Needs 001 merged: it extends the `registry` schema, the lookup function and the plate route that 001 created. Read `docs/data/israel-vehicle-data.md` before anything else; dataset ids, source field names, joins and value sets are there and are not repeated here.

```mermaid
flowchart LR
    EB([nightly trigger<br/>or by hand]) --> RUN[load run]
    RUN -->|for each dataset| DL[download bulk file<br/>to disk]
    DL --> ST[(staging table)]
    ST --> CK{rows > 0 and<br/>within 10% of last load?}
    CK -->|no| KEEP[keep yesterday's table<br/>mark dataset failed]
    CK -->|yes| HI[append changed readings<br/>to registry.history]
    HI --> SW[swap in one transaction<br/>set data_date]
    SW --> LIVE[(live registry tables)]
    KEEP --> LIVE
    LIVE --> LK[lookup_plate]
    LK --> API[GET /registry/plates/plate]
```

## 2. Functional requirements

**Day-one check (G-14). Do this before writing the loader.**

- **G-14.a** A script `services/listing/scripts/check_registry_access.py` fetches, for each core dataset, one row and one full page of 32,000 rows through the API, and prints for each: HTTP status, bytes received, time taken. The Builder runs it once from the sandbox and Tomer runs it once from the course EC2 instance. Its output from the instance is pasted into the PR.
- **G-14.b** If the instance cannot reach the API, stop and escalate. Do not build a workaround; the fallback is an Architect decision (ADR). The bulk files themselves are refused to our client (ADR 003), which is why the load uses the API.
- **G-14.c** Decisions confirmed at review, 2 Dec: `plate_status` is keyed by (`plate`, `status`), since a plate can be on several lists, and the two inactive files load as one dataset. A table `registry.load_runs` backs the run-status route; a run whose lock is gone reads as `failed` with error `interrupted`. `owner_type`, original use and recall category each gain the value `other` for values the source adds later.

**Datasets and tables (G-1, G-2, G-12)**

- **G-1.a** Tables in schema `registry`, one per dataset, columns named in English with the source field recorded in a mapping the loader owns:

  | Table | Source dataset | Key | Notes |
  |---|---|---|---|
  | `vehicles` | Vehicles | `plate` | Extends 001's table with `tyre_front`, `tyre_rear`, `engine_model` and `make_en`. 001's columns stay as they are |
  | `mileage` | Mileage and change flags | `plate` | `last_test_km` (null when never tested, G-7), `never_tested` (boolean), `original_use` (enum), `original_use_he`, `first_registered`, the four change flags as booleans |
  | `ownership` | Ownership timeline | (`plate`, `start_month`) | `owner_type` (enum), `owner_type_he` |
  | `recalls` | Open recalls per car | (`plate`, `recall_id`) | `recall_type` (enum: `safety_defect`, `service_campaign`), `category`, `description_he`, `opened_on` |
  | `recall_campaigns` | Recall campaign catalog | `recall_id` | maker, model, build range, `fix_he`, importer, phone, website |
  | `model_specs` | Model spec sheet | (`make_code`, `model_code`, `year`, `model_type`) | horsepower, engine volume, `gearbox` (enum: automatic, manual), `body_type_he`, airbags, the safety-system flags, weight, drive technology. Unmapped source columns are kept in one JSON column, not dropped |
  | `list_prices` | Importer list price | same four keys | `price_nis`, importer |
  | `plate_status` | Personal imports, inactive (both files), final cancellation, motorcycles, heavy trucks, public vehicles | `plate` | `status` (enum: `personal_import`, `inactive`, `cancelled`, `motorcycle`, `truck`, `public_vehicle`). Plate and status only (G-2) |
  | `licensed_garages` | Ministry list of licensed garages and test stations | licence number | name, town, licensed trades (G-12) |
  | `datasets` | none | `name` | `resource_id`, `data_date` (last good load), `row_count`, `last_run_at`, `last_status`, `last_error` |
  | `history` | none | `id` | `plate`, `field`, `old_value`, `seen_until` (date of the load that replaced it). Append-only |

- **G-12.a** The Builder finds the licensed-garages dataset on data.gov.il and records its resource id in `docs/data/israel-vehicle-data.md`. If it does not exist as a downloadable dataset, load nothing into `licensed_garages`, leave the table empty, and escalate: the Architect decides by ADR. The rest of this spec does not depend on it.
- **G-1.b** Four resource ids in the data doc are shortened or marked "to confirm". The Builder reads the full ids from the dataset pages and updates the doc in the same PR.

**The load (G-3, G-4, G-5, G-11, NF-39)**

- **G-4.a** The loader fetches each dataset through `datastore_search` in pages of 32,000 rows as CSV (ADR 003: `sort=_id`, `records_format=csv`, one request at a time, three retries per page), appends them to one local CSV file, then bulk-loads that file (`COPY`) into a staging table. It never inserts row by row and never asks the API for a single car. The file must hold as many rows as the API's `total`, or the dataset fails. The client name is `registry-loader/1.0`; no browser User-Agent.
- **G-3.a** Per dataset, in order: download, load to staging, normalise (G-7), check, append history (G-6), swap. The swap replaces the live table's contents and updates `datasets` in one transaction, so a reader sees either yesterday's rows or today's, never a mix and never an empty table.
- **G-3.b** The check: staging row count is above zero and within 10% of `datasets.row_count`. On the very first load there is no previous count and only "above zero" applies.
- **G-3.c** A dataset that fails at any step is left as it was. `datasets.last_status` becomes `failed` with the error. The run continues with the next dataset and ends as `partial` or `failed`; it never raises out of the worker handler in a way that loses the other datasets.
- **G-5.a** `data_date` is the date of the last good load of that dataset. The car card carries the oldest `data_date` among the datasets it used.
- **G-11.a** Two entry points, both safe to re-run: `POST /internal/v1/registry/load` (body: optional list of dataset names; default all) and a command-line wrapper for the first load. A second request while a run is in progress returns `409 load_in_progress`.
- **G-11.b** The nightly schedule is not in this spec: 005 owns schedules and 011 owns the EventBridge resource. This spec's contract is the internal route, which the worker calls on a `registry.sync` message.
- **NF-39.a** The load runs in a background task of listing-service, not inside the request. Reads are never blocked: the swap is the only moment a table is locked, and it is short.
- **NF-39.b** Downloaded files are deleted after a successful load of that dataset. Before downloading, the loader checks free disk and fails the run with `insufficient_disk` if less than 5 GB is free.

**Normalisation (G-7)**

- **I-8.a** `make_en` comes from a static map in code, make code to English make name, covering every make code present in the vehicles file. A code missing from the map gets null and is logged once per load with its count. The listing filter `make` (001, L-10.a) then matches `make_he` or `make_en`, and no longer `commercial_name`; `model` keeps matching `model_he` or `commercial_name`. `listings.car_make` is not changed by this spec: the filter reads the snapshot's two names.

- **G-7.a** VIN: uppercase, everything except letters and digits removed. The original is kept in `vin_raw`.
- **G-7.b** Owner type: both spellings of leasing map to `leasing`. An unknown value maps to `other` and is logged once per load with its count; it never fails the load.
- **G-7.c** Original use: mapped by the table in the data doc. The driving-school value is matched after removing quote characters and spaces.
- **G-7.d** `last_test_km = 0` is stored as null with `never_tested = true`.
- **G-7.e** Plates are stored as digits only in every table. The recalls file uses an uppercase plate column name.
- **G-7.f** Dates: `first_registration` and ownership months are year and month; test and validity dates are dates. A value that does not parse is stored as null and counted in the run log; it never fails the load.

**History (G-6)**

- **G-6.a** Before the swap, for every plate present in both the live and the staging table: if `last_test_km`, `last_test_date` or `test_valid_until` differ, one `history` row per changed field is appended with the old value. For `ownership`, a period present yesterday and absent today is appended.
- **G-6.b** `history` is never updated or deleted by any code path. The first load appends nothing.

**Lookup and car card (G-8, G-9, G-10, L-3, L-14)**

- **G-8.a** `lookup_plate(plate)` returns one of six outcomes, checked in this order: `vehicles` → `ok`; `plate_status` personal import → `ok_personal_import`; motorcycle, truck or public vehicle → `vehicle_class_not_supported`; inactive → `vehicle_inactive`; cancelled → `vehicle_cancelled`; nowhere → `plate_not_found`. A plate in `vehicles` is `ok` whatever `plate_status` says.
- **G-9.a** For `ok`, the car card adds to 001's fields: owner periods (type and start month, oldest first) and their count; `last_test_km` or `never_tested`; original use; the four change flags; open recalls, each with type, category, description, opening date and the fix from the campaign; list price when new; spec highlights (horsepower, engine volume, gearbox, body type, airbags, safety systems); `data_date`.
- **G-9.b** The spec and price joins use the four keys. When no row matches, those parts of the card are null and the card says which join missed; the lookup is still `ok`.
- **G-9.c** For `ok_personal_import` the card has the plate and the status only.
- **G-10.a** `has_registry_history` is false when the car has no `mileage` row and no `ownership` rows (in practice, first registered before 2017). It is a field, not an error.
- **L-3.a** `POST /listings` (001) now accepts `ok` and `ok_personal_import`, and rejects the other four with their own codes.
- **L-14.a** The car card and the listing response carry `needs_odometer_photo: true` when `never_tested` is true. Nothing is enforced here; the web app shows the warning. Spec 019 adds the check that needs a document reading before the listing goes live.
- **I-7.a** Every closed value set is returned as an enum code together with the original Hebrew value. No translated sentence is returned.

**Stale data (NF-5)**

- **NF-5.a** The car card and `GET /registry/status` carry `stale: true` when `data_date` is more than 3 days old.

**Per-model statistics (G-13, should)**

- **G-13.a** After a successful run, a table `model_stats` is rebuilt, one row per (`make_code`, `model_code`, `year`): number of recall campaigns, median `last_test_km` among tested cars, share whose original use is leasing or rental, median owner count. Rows built from fewer than 30 cars are not stored.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-39 | A full load of all datasets finishes within 60 minutes on the instance. Measured once on the real instance and recorded in the PR |
| NF-15 | `lookup_plate` and the car card answer within 300 ms (p95) with all tables loaded. Every lookup is by primary key or an indexed plate column |
| NF-5 | No code path reachable from a public route calls data.gov.il |
| NF-34 | Tests never download. They load small CSV fixtures with made-up rows through the same loader code |
| NF-30 | One log line per dataset per run: rows, duration, status, counts of unparsed and unmapped values |
| NF-32 | Migrations add the tables. Staging tables are created and dropped by the loader, not by migrations |

## 4. Interfaces

### Public, under `/api/v1`

| Method and path | Auth | Success | Error codes |
|---|---|---|---|
| `GET /registry/plates/{plate}` | none | `200` `{outcome, car}` with the full card (extends 001) | `422 invalid_plate` |
| `GET /registry/status` | none | `200` per dataset: `data_date`, `row_count`, `last_status`, `stale` | |

### Internal, under `/internal/v1`

| Method and path | Caller | Success | Error codes |
|---|---|---|---|
| `POST /registry/load` | worker, or by hand | `202` run id | `409 load_in_progress` |
| `GET /registry/load/{run_id}` | worker, or by hand | `200` run status and per-dataset results | `404 run_not_found` |
| `GET /registry/model-stats?make_code=&model_code=&year=` | agent-service (G-13) | `200` the row, or `404 no_stats` | |

### Settings

`REGISTRY_BASE_URL` (default the data.gov.il host), `REGISTRY_DOWNLOAD_DIR`, `REGISTRY_MIN_FREE_GB` (default 5), `REGISTRY_STALE_DAYS` (default 3). Resource ids live in code beside the column mappings, not in settings.

## 5. Acceptance criteria

Automated unless marked "real".

1. **AC-1** Loading the fixture files fills every table; `datasets` has one row per dataset with `last_status = ok`, a row count and today's `data_date`.
2. **AC-2** Lookup table test, one fixture plate per outcome: the six outcomes of G-8.a are returned, and a plate present in both `vehicles` and `plate_status` returns `ok`.
3. **AC-3** `POST /listings` succeeds for the `ok` and `ok_personal_import` plates and returns `422` with the outcome as `code` for the other four.
4. **AC-4** A fixture car with `kilometer_test_aharon = 0` is stored with `last_test_km` null and `never_tested` true; its card has `needs_odometer_photo: true` and no `0`.
5. **AC-5** Both spellings of leasing end as `leasing`; the driving-school value with the stray quote ends as `driving_school`; an invented owner type ends as `other` and the load still succeeds.
6. **AC-6** A VIN with a dash and 18 characters is stored normalised, with the original in `vin_raw`.
7. **AC-7** A second load whose vehicles file is empty leaves `vehicles` unchanged, sets that dataset to `failed`, and the other datasets still load. The run status is `partial`.
8. **AC-8** A second load whose vehicles file has 50% fewer rows is rejected the same way (10% rule).
9. **AC-9** A second load in which one car's `last_test_km` rose from 40,000 to 55,000 leaves 55,000 in `mileage` and one `history` row with `old_value = 40000`. A third identical load appends nothing.
10. **AC-10** While a load runs against a table, a concurrent lookup returns a complete result from the previous contents (a test holds the load before the swap and reads).
11. **AC-11** A second `POST /registry/load` during a run returns `409 load_in_progress`.
12. **AC-12** The car card of the full fixture car has: owner periods oldest first and their count, open recalls with the fix text from the campaign, the list price and the spec highlights. A fixture car with no matching spec row gets a card with those parts null and the missing join named.
20. **AC-20** After a load, a fixture car's `make_en` is filled from the map; filtering listings by the English make name finds it, and by an English model name no longer matches on `make`. An unmapped make code loads with null and one log line.
13. **AC-13** A fixture car with no mileage and no ownership rows has `has_registry_history: false` and outcome `ok`.
14. **AC-14** With `data_date` set four days back, the card and `/registry/status` show `stale: true`.
15. **AC-15** With free disk mocked below the limit, the run fails with `insufficient_disk` before any download.
16. **AC-16** No test opens a network connection to data.gov.il (the HTTP client is replaced and fails the test if called outside the loader's download function, which tests replace with fixture files).
17. **AC-17** (should) `model_stats` is rebuilt after a load; a model with fewer than 30 fixture cars has no row.
18. **AC-18** Real, on the instance: the access check (G-14.a) succeeds; a full first load completes; its duration, row counts per dataset and the database size on disk are recorded in the PR. Row counts are within 10% of the figures in the data doc.
19. **AC-19** Real, on the instance: looking up a real plate through the public route answers in under 300 ms. The plate itself is not written anywhere in the repo or the PR.

## 6. Out of scope

The nightly schedule and the `registry.sync` message (005, 011). Copying registry facts onto a listing as facts, and anything about badges (006). Showing the card and the odometer warning (010). Using `model_stats` in retrieval (004). The police stolen-vehicle check. Any dataset not listed in section 2.

## 7. Left to the Builder

The HTTP download method (resume, chunk size), the staging and swap technique (rename, truncate-and-insert inside a transaction, or partition attach) as long as AC-10 holds, index choices, the CSV dialect handling, how the background task is run and how "in progress" is tracked across a restart, fixture file layout.

If the bulk files turn out to have a different shape from the per-row API (column names, encoding), update `docs/data/israel-vehicle-data.md` in the same PR and carry on. If a dataset in section 2 cannot be downloaded at all, escalate.
