# 063D · Local backend evidence, 15 December 2026

Local readiness only. Nothing here is a live, model-quality or latency claim. The live gate stays pending until Tomer resumes live testing.

## What was run

| | |
|---|---|
| Tested tree | local merge 876ad9a5 = D test commits on B candidate b41ac2f2. Main 0562b4b1 has the same tree as b41ac2f2. The test commit d5c171454e79552b60aafbaa07c14b93e1d047ca on this branch (D tests rebased onto 0562b4b1) has a tree identical to 876ad9a5: `git diff 876ad9a5 d5c17145` is empty. Later commits on this branch change only this evidence file |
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
| test_063d_vehicle_journeys.py | 41/41 collected and passed (breakdown below) |

Baseline before the B fix (c7337bc0 + D): agent 1831 passed. Listing: 2211 passed and 1 failed (V04 HE, D-1 below), with 4 xfailed for the invented-claim checks. Worker/eval/deploy/scripts: 476 passed. How the 41 collected tests break down:

- 15 journey functions × 2 languages = 30 items. These cover the 32 journeys, because one function runs V07 and V08 as a single continued conversation.
- Invented-claim checks for V05, V12 and V16 × 2 languages = 6.
- B066 × 2 = 2.
- The search→ask→refresh→reprice journey × 2 = 2.
- The 201+ candidate check = 1.

30 + 6 + 2 + 2 + 1 = 41.

The listing suite includes 063A/B/C, the 95-name binding checks, 061 and 059J J4 regressions, the 048 bilingual pipeline over all 100 pairs and 230 turns (`test_find_pipeline`), the eval replay tests and the existing 30-search stalled-model wave (`test_find_pool`).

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
- **201+ candidates.** 205 better-trusted roofless copies were added, 217 live cars in total. The compound search returns the same 4 cars and runs **13 statements at both 12 and 217 cars**, so there are no per-car queries. This is asserted in the journey test, with the parse cached on the second search.

## Timings (local, fake model)

Timings were rerun on 91461e10. The product code there is main 0562b4b1, the tree that 876ad9a5 tested. Only `test_063d_timings.py` changed since then.

The earlier run had a bug. Its 217-listing case appended a trailing space, which normalises to the parse-cache key of the earlier compound samples. Its scripted parse was never used, and the case never made a parse call. The case now uses its own words, and the test asserts the parse calls for every Find path:
- same-words paths and the 217-listing case: 1 model call on the cold miss, then 0 on each of the 30 warm hits;
- new-words paths: 1 call on every sample;
- no scripted reply is left unused.

Each sample covers one HTTP request from client send to response, through both services.
Each language runs one test with one fresh agent app, and its paths are interleaved in one loop. "Cold" is the first sample of each path in that loop:

- Only direct Ask, the first request, is the first request on a fresh app.
- The other cold samples follow earlier requests in the same loop.
- The Find cold samples are cache misses on the parser.

After the cold sample each path has 30 warm samples. p95 is nearest-rank. The model is an instant fake, so these numbers are service and database time only.

"Listing SQL" is a proxy: the sum of `cursor.execute` time per statement on the listing engine. It leaves out row fetching, ORM work and Python ranking, so it is not the full retrieval stage. A conservative upper bound on retrieval is the whole fake-model HTTP request, which includes it.

| Lang | Path | Cold ms | Warm median ms | Warm p95 ms | Listing SQL median / p95 ms | Statements listing / agent | Model calls cold / warm | Errors |
|---|---|---|---|---|---|---|---|---|
| en | direct Ask | 223.1 | 41.1 | 97.1 | 10.4 / 13.1 | 19 / 2 | 0 / 0 | 0 |
| en | mixed Ask (V14) | 78.4 | 62.1 | 115.0 | 11.3 / 13.8 | 21 / 1 | 2 / 2 | 0 |
| en | simple Find, same words (miss, then hits) | 56.7 | 36.2 | 91.2 | 9.6 / 11.9 | 13 / 0 | 1 / 0 | 0 |
| en | compound Find, same words (miss, then hits) | 115.2 | 43.9 | 122.4 | 10.8 / 54.4 | 13 / 0 | 1 / 0 | 0 |
| en | simple Find, new words (all misses) | 38.2 | 38.7 | 118.2 | 9.1 / 11.6 | 13 / 0 | 1 / 1 | 0 |
| en | compound Find, new words (all misses) | 98.1 | 46.1 | 101.0 | 10.8 / 53.0 | 13 / 0 | 1 / 1 | 0 |
| en | compound Find, 217 listings (miss, then hits) | 50.6 | 44.1 | 47.8 | 10.5 / 13.7 | 13 / 0 | 1 / 0 | 0 |
| he | direct Ask | 117.1 | 40.7 | 44.9 | 10.8 / 12.8 | 19 / 2 | 0 / 0 | 0 |
| he | mixed Ask (V14) | 70.5 | 60.3 | 78.7 | 11.0 / 15.4 | 21 / 1 | 2 / 2 | 0 |
| he | simple Find, same words | 43.7 | 36.0 | 43.0 | 9.6 / 11.1 | 13 / 0 | 1 / 0 | 0 |
| he | compound Find, same words | 102.2 | 44.1 | 88.3 | 10.9 / 54.0 | 13 / 0 | 1 / 0 | 0 |
| he | simple Find, new words | 40.8 | 38.3 | 45.8 | 9.7 / 11.1 | 13 / 0 | 1 / 1 | 0 |
| he | compound Find, new words | 123.2 | 45.7 | 92.2 | 10.7 / 52.7 | 13 / 0 | 1 / 1 | 0 |
| he | compound Find, 217 listings | 44.3 | 43.3 | 47.7 | 10.5 / 12.3 | 13 / 0 | 1 / 0 | 0 |

Against the dispatch targets, all local:

- **Retrieval, warm, < 300 ms.** Bounded by the full HTTP warm p95, which is at most 122.4 ms on every path. The SQL proxy p95 is at most 54.4 ms.
- **First visible feedback (≤ 2 s) and complete answer (≤ 5 s).** Not established by these runs, because the model is an instant fake. The server side adds at most 122.4 ms warm p95 and at most 223.1 ms cold.
- **Timeouts:** 0.

The compound Find SQL p95 at 12 listings, about 53–54 ms, is higher than at 217 listings, 12–14 ms. This was not investigated, and no cause is claimed. Direct Ask HE was timed with "יש לרכב הזה חלון בגג?". The V04 demo phrase is covered by the journey test, which asserts 0 model calls.

Reproduce with `TB_063D_EVIDENCE=<file.json> uv run --frozen pytest services/listing/tests/test_063d_timings.py`. The test is skipped without the variable, so CI never gates on timing.

## Web results (TomerPC, reported by the PC owner, not rerun here)

`git diff 8fca052d 0562b4b1 -- web` is empty, so these results apply to the web on main. The package lock is unchanged from e4b7cb20.

- **Browser:** 231/231 passed in 7.9 min, on one worker. Before the C fixes it was 229/231. The run covers `vehicle-journeys.spec.ts` plus the reused question-source-link, buying-061e, find, ask-enter, car-chat, conversation and home-reset suites. Both V07→V08 regressions pass.
- **Unit (vitest):** 141/141 across 8 files. These include `HomeSearch.refinement.test.tsx`, `conversation.test.ts`, AskBar, HomeSearch locale and sell-locale, TurnReply and SearchResults.
- **D §2.4 UI timings (ms):** measured in the page from Enter, on a local production build against the mock API. There are 30 warm samples per path per language, and the cold sample is the first submit after page load. The figures include no database, model or network latency, so they cannot establish the 300 ms, 2 s or 5 s targets. Cache, DB query and model-call counts do not apply on this path.

| Path | Lang | First pending med / p95 | Useful = terminal med / p95 | Cold pending / terminal |
|---|---|---|---|---|
| Simple Find (V01) | he | 22.1 / 28.4 | 33.7 / 42.0 | 4.7 / 20.6 |
| Simple Find (V01) | en | 20.8 / 28.4 | 31.7 / 41.0 | 4.7 / 20.1 |
| Compound Find (V01→V02) | he | 7.7 / 11.4 | 20.3 / 36.4 | 4.9 / 12.5 |
| Compound Find (V01→V02) | en | 7.7 / 10.6 | 22.9 / 32.7 | 4.6 / 21.4 |
| Direct Ask (V04) | he | 4.2 / 5.3 | 13.9 / 23.9 | 7.0 / 30.1 |
| Direct Ask (V04) | en | 4.0 / 5.1 | 10.7 / 22.8 | 6.8 / 30.5 |
| Mixed Ask (fact + document claims) | he | 5.2 / 6.2 | 13.3 / 21.8 | 4.1 / 10.1 |
| Mixed Ask (fact + document claims) | en | 5.0 / 5.7 | 11.5 / 26.7 | 4.0 / 9.8 |

- The first useful content is the terminal rendered result on every path. It arrives in the same render that unlocks the bar, and the pending line is never counted as an answer. There were no timeouts.
- **"Useful content"** means the first results chip for simple Find, the roof chip for compound Find, and the new question item for Ask.
- **Limitation:** the browser tests check what the web sends and how it renders. The timing probe is a local script that is not committed. Its raw samples and the run logs are on TomerPC under `%TEMP%\tb-063d-web`.

## Defects found and their status

| ID | Finding | Repro | Owner | Status |
|---|---|---|---|---|
| D-1 | Hebrew V04 demo phrase "לפולו GTI הזאת יש סאנרוף?" missed the catalog shortcut: 2 model calls where EN made 0. The Latin registry identity "POLO" never matched "פולו", and test_063b injected a Hebrew identity value that real registry data lacks | `test_v04_…[he]` on c7337bc0 | B | fixed in 0562b4b1 (184704d1, 7dc5a8f2), passes |
| D-2 | No deterministic guard removed an invented "panoramic and opens" claim (V05) or an "interlock is installed" claim (V16) that cited the genuine catalog flag | `test_v05_an_invented…`, `test_v16_an_invented…` on c7337bc0 (were strict xfail) | B | fixed in 0562b4b1 (1b628494, 448613d7, ecf46333, b41ac2f2), xfails removed, pass |
| Env | WSL stops when idle, and the database then times out mid-run, which shows up as 500 internal_error. Kept alive with a background `wsl sleep` | n/a | n/a | environment only |

## Unverified or unobserved

- **Paired evaluator on recordings: 0 of 230 turns observed.** No compatible sanitized recording exists in the repo. `python -m search` gives 0 observed and 0 passes, as required. The bundled mock observes 2 of 230 and fails its intentional control. Neither is a product score. The 100 pairs are exercised only by the scripted `test_find_pipeline`, which tests wiring, not interpretation.
- **Model interpretation accuracy, Hebrew/English parse agreement and refusal or injection quality.** These need the real model. Live gate.
- **First visible feedback and terminal render timings against real services.** These were measured only against the web mock (see Web results), so they hold no service or model latency. The end-to-end user timing against the real model is a live-gate item.
- **Mixed registry/document attribution.**
  - Covered: B's merged guard and quote-check unit tests in `services/agent/tests/test_063b_catalog_answers.py` (#308). These use constructed sources.
  - Not verified: an end-to-end run with a real uploaded document through the document pipeline (V13 with a document present), and a conflicting published seller reply. D's backend journeys run with no documents.
- **Concurrency wave.** Only the existing 30-search stalled-model wave (`test_find_pool`, mocked agent) ran. No separate 30-visitor wave through both services was run.
- **Live readiness.** Real inventory, real Bedrock, the deployed site, and the 048 thresholds (≥98% extraction and language agreement, 100% hard compliance): pending. Estimate calls and cost before any paid run.

## Revert order

Per the brief, if needed: C (#307, 800add62), then B (#308 0562b4b1 and #306), then A (#305). This branch adds tests and this note only, so reverting it changes no behaviour.
