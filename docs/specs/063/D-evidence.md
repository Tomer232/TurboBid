# 063D · Local backend evidence, 15 December 2026

Local readiness only. Nothing here is a live, model-quality or latency claim. The live gate stays pending until Tomer resumes live testing.

## What was run

| | |
|---|---|
| Tested tree | local merge 876ad9a5 = D tests on b41ac2f2. Its tree is identical to this branch, which is the D commits rebased onto main 0562b4b1 (`git diff 876ad9a5 HEAD` is empty) |
| Earlier baseline | c7337bc0 (final C candidate) plus D tests, before the B fix |
| Dictionary | vehicle catalog revision 063A.1, parser version 063C.1/063A.1 |
| Services | listing 0.7.0, agent 0.7.0, worker 0.7.0, common 0.1.0 |
| Machine | Windows 11 laptop, Python 3.12.2, `uv run --frozen` |
| Database | isolated WSL Ubuntu PostgreSQL 18.7 with pgvector 0.8.1 at 127.0.0.1. Tests used `TEST_DATABASE_URL=…/turbobid_test_063d`, which gives the agent database `turbobid_test_063d_agent`. `vector` was created in it once, as the postgres user |
| Fakes | Bedrock (`FakeBedrockRuntime`, scripted replies), S3/SQS (moto). No AWS, no paid or live calls, no deployment |
| Real parts | listing-service and agent-service apps, their HTTP handlers and SQL, connected over in-process HTTP (`document_flow_testkit.in_process`) |

What a scripted reply can and cannot show: a find reply is the correct reading of the words, and an assistant reply quotes only what `get_facts` returned. These replies test interpretation→SQL wiring, filters, ranking, criteria, notices, quote checks, guards, persistence and relay. They never test the model's accuracy.

## Combined offline results on the tested tree (876ad9a5)

| Suite (CI grouping) | Result |
|---|---|
| ruff check, ruff format --check, listing and agent OpenAPI `--check` | green |
| services/agent/tests | 1901 passed |
| libs/common/tests + services/listing/tests | 2220 passed, 2 skipped (the opt-in timing test) |
| services/worker, eval, deploy, scripts tests | 476 passed, 92 skipped (Linux-only deploy and Caddy tests) |
| test_063d_vehicle_journeys.py | 41/41 (32 journeys, plus B066 ×2, invented-claim checks ×6 and the search→ask journey ×2 run inside the 41) |

Baseline before the B fix (c7337bc0 + D): agent 1831 passed. Listing: 2211 passed and 1 failed (V04 HE, D-1 below), with 4 xfailed for the invented-claim checks. Worker/eval/deploy/scripts: 476 passed. The listing suite includes 063A/B/C, the 95-name binding checks, 061 and 059J J4 regressions, the 048 bilingual pipeline over all 100 pairs and 230 turns (`test_find_pipeline`), the eval replay tests and the existing 30-search stalled-model wave (`test_find_pool`).

## The 32 journeys (V01–V16 × EN/HE)

The oracle is the made-up `INVENTORY` in `services/listing/tests/vehicle_journeys_testkit.py`. Each expected set and order was worked out by hand from that table. Each row below passed in both languages on 876ad9a5. "Model calls" counts fake Bedrock Messages calls per step.

| ID | Expected (independent) | Observed | Model calls | Owner if it fails |
|---|---|---|---|---|
| V01 | ≥5 seats, so the 4-seat MX-5 is out. Tiers by points, then known hp (250 › 207 › 180 › 150 / 204 › 140 › 120 › unknown). Signals disclosed. No "fun"/"safe" claim | as expected; why quotes 250 hp | 1 | C |
| V02 | + roof and ≤ ₪600,000: 600,000 in, 600,001 out, roof 0 and unknown out. Prior criteria kept | as expected | 1 | C |
| V03 | Only the roof changes strength. Unknown roof stays eligible with no point. Filters identical | as expected | 1 | C |
| V04 | Polo GTI listed / absent / unknown on one name. Known values: catalog quote, 0 model calls, no relay. Unknown: never answered as present or absent | as expected after B. Before B, HE made 2 model calls (D-1) | 0 / 0 / 2 | B |
| V05 | Not the shortcut. No panoramic or opening claim. The invented claim citing the flag is removed | as expected after B. Before B, the invented claim was kept (D-2) | 2 | B |
| V06 | One question, no results, no catalog or preference criteria, no age or kinship words | as expected | 1 | C |
| V07→V08 | Asks weight and brakes. Then braked ≥900 kg: 1,500 and exactly 900 in, the 900 kg unbraked sedan out, unknown out. Night + parking rank A and B above E | as expected | 1 + 1 | C |
| V09 | Explicit false only: unknown roofs excluded | as expected | 1 | C |
| V10 | Automatic AND (camera OR reverse braking): camera branch, braking branch, neither, and a manual with both | as expected, one OR group | 1 | C |
| V11 | Lane warning + manufacturer source, paired system shown. Local install and lane keeping alone never substitute | as expected | 1 | C |
| V12 | No 400 km claim. An invented range citing the voltage is removed (number check) | as expected | 2 | B |
| V13 | No documents: chunks searched, nothing cited, catalog not presented as the documents. At most one relay | as expected | 2 | B |
| V14 | Partly answered: 7 seats cited, nothing about blind spot. At most one relay | as expected | 2 | B |
| V15 | 4X4 AND 5 doors AND adaptive cruise: the 4X2 SUV without cruise fails. Branch: adding "no sunroof" empties the result and offers a revision | as expected | 1 + 1 | C |
| V16 | "Actually" is never the shortcut. No installation claim. The invented claim citing #93 is removed | as expected after B. Before B, the invented claim was kept (D-2) | 2 | B |

Extra checks, counted outside the 32:

- **Search → open → ask → refresh → reprice** (EN/HE). The roof in the find reasons is the roof the direct answer quotes, with 0 calls. After a catalog refresh, the next search drops the car and the next answer says "no". The stored earlier answer keeps its quote. A price of ₪600,001 removes the wagon at once. No relay.
- **B066 under ADR 016** (EN/HE). Every automatic stays eligible with yes, no or unknown performance evidence. Both manuals are out, the MX-5 performance variant included. The Polo GTIs rank first. Then known hp beats the reversed trust order: 250 hp, trusted less, ranks above 207 hp. A deliberately swapped expectation fails. `prefer.signal.performance` is shown with a notice. targets/probes/find_replies were changed as frozen in C-find.md (diff checked against 3a5e6acb).
- **201+ candidates.** 205 better-trusted roofless copies were added, 217 live cars in total. The compound search returns the same 4 cars and runs **13 statements at both 12 and 217 cars**, so there are no per-car queries.

## Timings (local, fake model, 876ad9a5)

Each sample covers one HTTP request from client send to response, through both services. Each path and language has 1 cold sample (first request on a fresh agent app and an empty parse cache) and 30 warm samples. p95 is nearest-rank. SQL is the summed statement time per engine. The model is an instant fake, so these numbers are service and database time only.

| Lang | Path | Cold ms | Warm median ms | Warm p95 ms | Listing SQL median / p95 ms | Statements listing / agent | Model calls | Errors |
|---|---|---|---|---|---|---|---|---|
| en | direct Ask | 203.8 | 39.6 | 42.5 | 10.7 / 12.8 | 19 / 2 | 0 | 0 |
| en | mixed Ask (V14) | 68.9 | 57.8 | 65.7 | 11.3 / 12.9 | 21 / 1 | 2 | 0 |
| en | simple Find, same words (cache hit) | 52.8 | 34.3 | 36.2 | 9.6 / 10.7 | 13 / 0 | 0 | 0 |
| en | compound Find, same words (cache hit) | 110.2 | 41.2 | 92.7 | 10.4 / 53.2 | 13 / 0 | 0 | 0 |
| en | simple Find, new words (cache miss) | 37.3 | 36.7 | 39.2 | 9.5 / 10.3 | 13 / 0 | 1 | 0 |
| en | compound Find, new words (cache miss) | 94.6 | 43.9 | 93.9 | 10.4 / 54.2 | 13 / 0 | 1 | 0 |
| en | compound Find, 217 listings | 43.7 | 41.6 | 43.9 | 10.6 / 13.1 | 13 / 0 | 0 | 0 |
| he | direct Ask | 105.4 | 39.2 | 41.5 | 10.8 / 11.6 | 19 / 2 | 0 | 0 |
| he | mixed Ask (V14) | 58.1 | 58.7 | 62.6 | 11.9 / 13.4 | 21 / 1 | 2 | 0 |
| he | simple Find, same words | 38.5 | 34.3 | 36.2 | 9.4 / 10.0 | 13 / 0 | 0 | 0 |
| he | compound Find, same words | 94.7 | 42.2 | 87.8 | 10.6 / 53.3 | 13 / 0 | 0 | 0 |
| he | simple Find, new words | 35.1 | 36.6 | 38.5 | 9.5 / 9.9 | 13 / 0 | 1 | 0 |
| he | compound Find, new words | 92.3 | 44.1 | 93.9 | 10.5 / 54.4 | 13 / 0 | 1 | 0 |
| he | compound Find, 217 listings | 41.5 | 42.4 | 47.7 | 10.7 / 12.7 | 13 / 0 | 0 | 0 |

Against the dispatch targets, all local:

- Warm retrieval p95 is under 300 ms on every path. The highest is 54 ms listing SQL.
- End-to-end p95 is under 94 ms with an instant model, well inside 5 s. This is not a measurement of the real model.
- Timeouts: 0.

The compound Find p95 SQL of about 54 ms is a minority of samples at 12 listings. The 217-listing run is lower, so this reads as cache or plan warm-up noise, not growth with inventory. Direct Ask HE was timed with "יש לרכב הזה חלון בגג?". The V04 demo phrase itself is covered by the journey test at 0 calls.

Reproduce with `TB_063D_EVIDENCE=<file.json> uv run --frozen pytest services/listing/tests/test_063d_timings.py`. The test is skipped without the variable, so CI never gates on timing.

## Defects found and their status

| ID | Finding | Repro | Owner | Status |
|---|---|---|---|---|
| D-1 | Hebrew V04 demo phrase "לפולו GTI הזאת יש סאנרוף?" missed the catalog shortcut: 2 model calls where EN made 0. The Latin registry identity "POLO" never matched "פולו", and test_063b injected a Hebrew identity value that real registry data lacks | `test_v04_…[he]` on c7337bc0 | B | fixed in 0562b4b1 (184704d1, 7dc5a8f2), passes |
| D-2 | No deterministic guard removed an invented "panoramic and opens" claim (V05) or an "interlock is installed" claim (V16) that cited the genuine catalog flag | `test_v05_an_invented…`, `test_v16_an_invented…` on c7337bc0 (were strict xfail) | B | fixed in 0562b4b1 (1b628494, 448613d7, ecf46333, b41ac2f2), xfails removed, pass |
| Env | WSL stops when idle, and the database then times out mid-run, which shows up as 500 internal_error. Kept alive with a background `wsl sleep` | n/a | n/a | environment only |

## Unverified or unobserved

- **Paired evaluator on recordings: 0 of 230 turns observed.** No compatible sanitized recording exists in the repo. `python -m search` gives 0 observed and 0 passes, as required. The bundled mock observes 2 of 230 and fails its intentional control. Neither is a product score. The 100 pairs are exercised only by the scripted `test_find_pipeline`, which tests wiring, not interpretation.
- **Model interpretation accuracy, Hebrew/English parse agreement and refusal or injection quality.** These need the real model. Live gate.
- **First visible feedback and terminal rendered result timings.** These are web-side. The PC owner's browser run covers states, not p95 samples. Unmeasured here.
- **Web journeys.** Owned by PC, test commit 53a8eaa1 on this branch. PC reported that both V07→V08 browser regressions pass on web tree 8fca052d, which is the same web tree as main. PC's evidence is theirs and was not rerun here.
- **Mixed registry/document attribution with a real uploaded document (V13 with documents) and conflicting seller replies.** B is extending those mixed-citation cases. Not covered by D's backend journeys.
- **Concurrency wave.** Only the existing 30-search stalled-model wave (`test_find_pool`, mocked agent) ran. No separate 30-visitor wave through both services was run.
- **Live readiness.** Real inventory, real Bedrock, the deployed site, and the 048 thresholds (≥98% extraction and language agreement, 100% hard compliance): pending. Estimate calls and cost before any paid run.

## Revert order

Per the brief, if needed: C (#307, 800add62), then B (#308 0562b4b1 and #306), then A (#305). This branch adds tests and this note only, so reverting it changes no behaviour.
