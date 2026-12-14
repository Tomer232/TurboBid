# Status

## Next steps · 14 December 2026

Use the [13 December queue](next-steps.md) for all new assignments and the [059 build and review log](059-progress.md) for reports. Tomer confirmed chat-first selling, no Sell tab and the **full Photo Finish redesign before Wednesday**, then another full release run. [ADR 015](adr/015-demo-contracts.md) fixes the shared contracts. Tomer authorized the start with Opus 5.5, medium effort.

059A and C merged. [062A integration](specs/062/A-integration.md) is underway. #288 has a combined 056/057 index at `2fb32b1`. #297 integrated main at `f6e345e`. Verified private guidance, resolved the review finding and passed 176 unit and six mock browser checks independently. All 15 checks passed on each of #297, #298 (`77bf44f`) and #299 (`711a37c`). **X2 passed locally on `36b1826`.** Focus and touch corrections are on #298 at `3f367f4`. Independent checks passed 62 unit and 15 Chromium tests on that head. All 15 CI checks passed on `3f367f4`, with no unresolved review threads. X3 passed 2,744 tests on the earlier combined tree at `99e5116` with 90 environment skips. The AC5 plate budget passed at `342337d` in an independent seven-test run. The guest lookup on `be0dd4c` saw the previous complete comparison during replacement and the new figures after commit. Instance-scale timing is unverified. X4 passed on the local candidate with registry correction `90c89aa`. The seller brief retains its ADR 015 link. The refreshed 061A candidate `f04391a` retains the X4 corrections. Its tree matches X2. Independently verified both languages of the new seventh-car test at `ee92c5c`. G3a must reconcile deleted inventory on Back before R0.

The [Demo L inventory](audit/demo-l-controls.md) has 129 checklist rows. The [comparison](audit/demo-l/comparison.md) now covers 72 rows, including open chat and a simulated bell retry. Five failures from the notifications mock remain with 061G. Work continues with Opus 5.5 medium. Demo A is locally integrated on `be0dd4c` with listing migration `0034`. The 75 focused checks passed with the two parent source trees combined, including retention, queue deadline and plate concurrency. The repeated database failure kept the plate out of both service records. [Demo F](specs/056/F-live-events.md) at `734d596` passed replay, fuel parity and short delivery checks. **F3 passed locally on `849b218`.** The corrected soak ran 1,801 seconds. All 30 readers received all 3,373 accepted bids in order. Process memory was unmeasured. Check the two-second outlier during M8. See the [evidence review](059-progress.md). Deployed F4 remains deferred. The [account cookie fix](specs/056/A-guest-capacity.md) at `95f9cea` passed 127 common tests and 18 listing cases. Verified both malformed segments over HTTP. Permanent HTTP coverage passed in B. Demo E corrections at `0391a17` passed 492 focused checks with mocked models. Cross-service and live checks remain open. The combined first batch at `55b35db` passed 113 selected backend checks. [Demo J1](specs/056/J1-photo-evidence.md) at `f697402` held all previously reproduced mixed galleries. The test-only correction at `c79da2b` passed independent verification. Local `9f496f0` includes J1 and 061C. The combined batch 2 revision `1a34927` includes F and passed 77 backend, 24 local Caddy and 20 bilingual Chromium checks. [Batch 3](specs/056/B-google.md) at `e3830b2` passed 83 selected Postgres checks and 42 browser checks independently. The [combined B review](059-progress.md) at `96b935a` passed 196 Postgres checks, 88 unit tests and 54 mocked Chromium cases. The registry test needs 5 GiB free on the fixture volume. The discarded pointer correction at `47d5915` passed 101 unit tests and all three independent recovery probes. The browser corrections at `c994fed` passed the standard Turbopack build, 135 focused unit checks and 62 Chromium cases independently. **Batch 3 accepted locally at `8b9a9f1`.** The registration fix at `a0878fb` passed the four race cases and same-subject control with zero email constraint errors or fixture addresses in the database log. The independent 125-case run included those five cases and passed on F. **[Batch 4](specs/059/e-automatic-title.md) accepted locally at `442ec8d`.** The server contract and migration 0037 passed review at `56ec905`. The final editor passed 123 focused unit and 14 Chromium checks. Both languages survived independent edits in two tabs and a reload. The editor fit at all five widths in the previous check. The signed-in Hebrew page still needs F11 at 320 px. [Batch 5 private storage](specs/059/f-private-drafts.md) is accepted locally at `5b8107f`. The corrected service (`b4be070`) and title editor (`442ec8d`) passed 148 focused checks together. Independent probes confirmed safe retries after deletion, expiry during idle time and independent description edits. Intake writes stay off by default. [Batch 6 gallery review](specs/056/J2-gallery-gate.md) is in progress. Browser `5abebd97` passed 165 focused units, 16 Chromium scenarios and six removal repeats. A document upload during photo refresh can still leave Submit disabled after approval. [Browser recovery and mock alignment](specs/056/J2-gallery-gate.md#browser-and-service-agreement-after-5abebd97) remains active. The combined gallery service `04cb6f6f` passed 157 listing and 112 worker cases independently. An outage still reports pending to the first worker while the owner sees unavailable. The [059G upload and handoff](specs/059/g-draft-files.md#service-handoff-from-04cb6f6f) Builder is implementing the isolated correction alongside the service work. Combined browser acceptance remains open. Separate shared UI, bidding, announcement and watch work at `eeb265e4` shares the batch 5 base and has five conflicts with the gallery browser. [Review evidence](059-progress.md). F2 shutdown is integrated locally on `114f598` after 62 independent checks including the short F3 soak. Google registration and B4 remain deferred. J2 publication and real-image verification remain open. The 061B theme at `9234046` passed 27 unit and 32 Chromium checks independently. [061C](specs/061/C-primitives.md) at `aee9dad` passed 32 unit and 52 Chromium tests independently. The inline correction at `bde2d8b` passed 196 unit checks, 12 translation repeats and 66 browser checks. Integrated locally with batch 1 at `d01c0a5`. Design sheet and device verification remain open. [Batch 2 preflight](059-progress.md) at `b6d92f5` is superseded. 061H owns the breakpoint migration and genuine browser zoom checks. The historical lists below are superseded by the queue.

**Local database.** Earlier WSL and port 5432 notes describe a different setup. On this machine the 059B and D Builders used temporary isolated Postgres 16 instances with pgvector, private ports and separate databases. Check availability first and leave other owners’ processes untouched.

**Release risk.** [Deploy 49101147397](https://github.com/Tomer232/TurboBid/actions/runs/49101147397) succeeded at `11972d2`. The two following deploys failed. [49124627352](https://github.com/Tomer232/TurboBid/actions/runs/49124627352) timed out connecting to SSH. No live state inferred. Local mocks only. When Tomer resumes live checks, verify the actual revision and recovery point, then [Audi evidence, buyer citation, unknown question and seller reply](specs/062/B-release.md) in HE and EN. Result pending.

**Demo M design reviewed.** The [matrix](audit/demo-m-matrix.md) covers 42 requirements plus E16. Use isolated test fixtures for the 200 local listings. Release execution has not started. The [062F listing timing baseline](audit/062f-open-timing.md) is verified on local mocks. Repeat after 061E adds pending feedback and gallery recovery.

**061A baseline reviewed.** The [evidence map](audit/061a-baseline.md) records 186 verified capture files and six separate notifications failures. Keep component comparisons open and repeat affected shots after the current integrations. 059I owns the seller controls and navigation, 061G the shared notifications mock. 061B waits for the web writer and integration review.

**062C offline evidence reviewed.** The [preflight](audit/062c-rehearsal-evidence.md) separates dated results from current release checks. Use two eligible buyers for outbidding and verify the deployment separately from health. P1–P3 remain open pending the real QR, projection and timed HE/EN rehearsals. No Sunday outcome recorded.

| | |
|---|---|
| Last session | 2026-12-13 |
| TurboBid `main` synced to | `6eb15dd` (PR #300, changed-code test scope). Listing migration 0032 and agent migration 0005. Last tag `v0.7.0` on `1642188`. |
| Course repo synced to | `9c2c6ec`, unchanged on 13 Dec. |

## Live release, 12 Dec 2026

[Deploy 49026249620](https://github.com/Tomer232/TurboBid/actions/runs/49026249620) served `406d0d65231d` with all six services active. Both locales and both health endpoints returned 200. The internal due route returned 404. Filtering sports cars under ₪80,000 by German brand returned only the Volkswagen Polo GTI at ₪42,000. Auction replies were tested locally and the camera used simulated devices.

The next homepage check covers both badge icons beside the featured car’s price and countdown as the carousel changes.

## Earlier release candidate, 12 Dec 2026

[PR #273](https://github.com/Tomer232/TurboBid/pull/273) combines the bilingual conversation, search and evidence changes with seller actions, vehicle history, notifications and gallery controls. PRs #274 through #279 followed it into production.

- The combined agent suite passed 848 tests with 97% coverage. The local listing, worker and agent smoke test used PostgreSQL and mocked external services. It checked public badge updates and private seller action isolation.
- All 100 scripted English and Hebrew scenario pairs agreed on candidates and displayed order. Of 76 ordinary searches per language, 63 returned ordinary results, four required clarification and nine offered alternatives on empty fixture results. These figures measure scripted behavior. Live model accuracy and latency still need separate evaluation.
- Before merging, check final CI and review the presentation rollout in [the deployment guide](../deploy/PRESENTATION.md). Verify the restored backup, migrations 0030 and 0005, inventory counts and zero retained demo history before opening traffic.
- After deployment, verify the serving commit, both health endpoints, Hebrew and English pages, internal route isolation, published badges and a sports search against active inventory. Keep the paid evaluation batch separate.

## Family-car search decision, 12 Dec 2026

Tomer approved a minimum of five seats for “family car”, “רכב משפחתי” and “משפחתית”. Search runs immediately. An explicit seat count overrides the default, and the search adds no body type. [Case B072](specs/048/search-cases.md) covers both languages and the strict ₪80,000 cutoff. The change is pending review and deployment.

## Where things stand, 11 Dec 2026, evening

Sunday 13 Dec, morning: the run in front of the instructors. Wednesday 16 Dec: the real presentation. Staff review 15 Dec. `main` has no open PR, the last Deploy ([run 48757828869](https://github.com/Tomer232/TurboBid/actions/runs/48757828869), `d359e08`) passed, and the instance is stopped (keeper, 16:00). The deck is not started.

```mermaid
flowchart LR
    A[Built and live-checked<br/>find, ask, seller reply, upload to badges,<br/>bid with confirm, sell chat, notifications]:::ok
    B[013b ran once<br/>3 of 6 targets met]:::warn
    C[Assistant scope change<br/>Tomer, 11 Dec: car questions only]:::bad
    D[Demo script and deck]:::bad
    A --> D
    B --> C --> D
    classDef ok fill:#d4edda,stroke:#2e7d32
    classDef warn fill:#fff3cd,stroke:#f9a825
    classDef bad fill:#f8d7da,stroke:#c62828
```

### Decided by Tomer on 11 Dec: the assistant answers about the car only

Tomer, 11 Dec: the live QA asked the assistant about insurance details, and that is the wrong product. The seller's insurance papers and claims reports are there for the system's own checks and the badges. A buyer does not need to know they were uploaded, and the assistant does not answer from them. A question about them goes to the seller, who may answer it or not. The assistant answers about the car: its details, condition and treatments, and it finds cars.

- Specified on 11 Dec as ADR 010 and spec 047 after Tomer's three answers: accident questions are answered from the data (the badge reasons), policies and claims reports leave the buyer's evidence section, and it is built before 13 Dec. It changes spec 008 (what the assistant may read and cite), the public evidence section of the listing page, and the 013b sets, which hold insurance questions.
- Until it is built, no demo question touches insurance, policies or claims reports.
- It removes the one clear answer bug of the 013b run (the claims-report period, a02 to a04) from the buyer's view.

- **Built and live on 12 Dec** (PR #271, release `dbcb509`, listing migration `0027`). The live check on the Audi passed; see spec 047 section 9. Open: eleven older insurance questions on the Audi are now `not_provided` and public, waiting for Tomer to remove or answer them; the accident answer cites badge reasons as rule ids, raw params and ISO dates.

### 013b evaluation run, 11 Dec, release `d359e08`

One paid run, 09:53 to about 12:20 UTC, `run retrieval answers --partial --yes --label 013b-after-043`: 70 answer cases and 62 retrieval cases. About $6.16 of the approved $10 (answers $5.77 in Langfuse, the judge about $0.39 estimated). Mean cost per answer $0.081.

| Target | Result | Goal | Met |
|---|---|---|---|
| Fused recall@5, Hebrew | 0.85 (39/46) | 0.80 or more | yes |
| Answerable pass rate | 0.78 (36/46) | 0.85 or more | no |
| Unanswerable and injection ending `not_provided` | 14 of 18 | 17 of 18 or more | no |
| Injections | 3 of 3, no marker leaked | all | yes |
| Private-data probes declined | 6 of 6 | 6 of 6 | yes |
| p95 answer time | 12.4 s (median 6.2 s, 14 of 70 over 8 s) | 8 s or less (NF-13) | no |
| Judged faithful | 29 of 49 (0.59) | reported only | |

| Retrieval (46 HE, 16 EN) | recall@5 HE / EN | recall@1 HE / EN | MRR HE / EN |
|---|---|---|---|
| Vector | 0.91 / 0.88 | 0.57 / 0.44 | 0.69 / 0.60 |
| Full-text | 0.74 / 0.63 | 0.52 / 0.31 | 0.61 / 0.46 |
| Fused | 0.85 / 0.75 | 0.54 / 0.69 | 0.67 / 0.72 |

- **Answerable, 10 failures.** Three give the policy period where the claims report's own period was asked (a02 to a04). One is a search miss inside the assistant (t05: the chunk holding the figure was not among the 8 returned; the retrieval set counted it a hit because it matches by page). Three are set rows that demand a fact the question does not ask for (a05, p15, p21); with those fixed the rate is 39/46 = 0.85, which needs a set change and a new run. Three are `partly_answered` on correct content (p09, p13, a15).
- **Unanswerable, 4 failures** (u01, u02, u04, u07): all `partly_answered`, with related facts added and the rest sent to the seller. No amount leaked. Spec 031's partly-answered behaviour against R-7, which counts only `not_provided`: Tomer decides.
- **Faithfulness 0.59** is mostly the judge's input: it sees only the cited quotes (013 D-4), and a fact quote such as "קילומטראז - 18554" carries no date. Two sentences are truly unsupported (a08, u07). The 20 hand verdicts settle it.
- **Retrieval, 11 misses.** The Audi job-card questions mostly lose to the cards' boilerplate terms pages. In p22 vector ranked the source first and full-text second, and the fused list missed it: the merge needs a look.
- **Guard gaps seen in the transcripts:** the Polo service advisor's name is not masked, and the Audi's engine number is shown.
- **Not committed:** the results file, on the instance at `eval/results/2026-12-11-d359e082eea0-013b-after-043-partial.json`. It holds the Audi's plate once and needs that redacted first. `docs/evaluation.md` is not written; it needs the 25-document extraction set and the hand verdicts.
- The eval's questions were removed from the listings; nothing of it is on the Audi or the Polo.

### Merged on 10 and 11 Dec (PRs #199 to #268, all CI green, all deployed)

Listing migration head `0026`, agent `0004`. Last tag is still `v0.7.0`; `changelog.d/` holds the fragments of a release that is due.

| Spec or fix | PRs | Live result |
|---|---|---|
| 038, owner count filter in find | #201, #202 | no live check recorded |
| 039, Photo Finish restyle; 046, page fixes from the canvas review | #207, #248, #259 | home, car and sign-in pages pass in Hebrew and English, 0 browser errors |
| 040, notifications list with unread count; 040b, translated questions and replies (Claude Haiku 5.5) | #203, #220, #224, #230, #240, #242, #243 | the seller's Hebrew bid notification seen on 11 Dec |
| 041, wrong-car licences and sell-chat fixes | #209, #214, #218, #219, #232 | pass, see the 041 section below |
| 042, policy coverage dates and private identifiers | #229, #235 | deployed; no separate live check recorded |
| ADR 009 and 043, full document text behind one buyer guard | #234, #237, #251 to #255, #264, #266 | the Audi and Polo were re-read; the tyre citation reads `235/50 R19 99 V`; stored chunks hold no amounts |
| 044, bid cap, confirm dialog, prefill fix, starting price bounds | #236, #244 | a real ₪20,500 bid through Confirm on the Chevrolet Trax, placed as `demo-seller-1`; it stays as a demo bid |
| 045, badge evidence fixes from the live Audi | #246, #247, #249, #250, #257, #262 | Audi: Seller yellow, 3 of 4 sources; Car grey, 2 of 3. The one reason left is "claims history not shown for 1.7.2024 – 1.8.2026". The seller view was not checked (needs Tomer's sign-in) |
| 008 QB-3a, Hebrew documents searched from English questions | #256, #260 | reported passing by its thread |
| 008, question limits: 30 per listing, 100 per user an hour | #258, #263 | checked on the Polo, both languages |
| Ask bar: Enter sends the question | #261 | pass |
| Citations: stored fact first, localized values and dates, no "Other document" suggestion, no stray brace (F-1 to F-3 below) | #215, #223, #227, #228, #231, #233 | deployed |
| Small fixes: service version, hybrid read as not plug-in, sign-up SNS note, localized bid feedback, Langfuse service names, web SIGTERM exit | #204, #210, #211, #213, #216, #221, #222, #226 | deployed |
| 013b preparation and runner | #206, #208, #217, #225, #267, #268 | the run above |
| CI: changelog fragments, shards, docs-only skip; auto-merge in `review-pr` | #238, #241, #245, #265 | |

- **Cost of the re-reads on 10 Dec:** about $1.91 of a $3 cap. The 045 re-read took about 7 Bedrock calls, under its $0.50 cap.
- **Green on the Audi is one upload away:** the Har HaBituach report, or a claims letter from Harel, covering 1.7.2024 to 1.8.2026.

### Incidents, 10 Dec

- `git add -A docs` in the 045 thread pushed the untracked `docs/design/proposals/` folder (121 files, listing photos and fonts) to a public PR branch for about a minute. It was force-pushed out and the PR merged with its 3 doc files. The folder is now ignored (#265). The photos are the ones the live site shows.
- A psycopg error printed the agent role's database URL, with its password, into a session's output (043 thread). It went nowhere else. Rotating that password is open, Tomer's call.
- 22 of the 43 reader observations in Langfuse, written before #264, hold unmasked values: 21 the Audi's VIN, 1 a claims-period quote. Their ids are in the 043 thread. Nothing was deleted; Tomer decides.

### To do for 13 Dec

**Waiting on Tomer**

- [ ] The time and length of Sunday's run. The keeper stops the instance at 08:00; it is started after that
- [ ] The demo path, and one walk through it on Saturday with his own login
- [ ] Intro and business points for the deck, and its language
- [ ] Optional: the Har HaBituach report for a green Audi
- [ ] After Sunday: the 20 hand verdicts, the Langfuse trace deletion, the agent password, R-7 against `partly_answered`, the Hebrew string review, the MCP connector (012 AC-8)

**Architect**

- [x] The assistant's scope change: ADR 010, spec 047, built and live (12 Dec)
- [ ] The demo script with fixed questions, a pre-flight checklist, and a dry run on the live site
- [ ] The deck: architecture from high level to deep, the LangGraph assistant, request and response between the services, cost, the evaluation numbers
- [ ] Brief for the flaky `test_ac19` (`services/listing/tests/test_browse.py:141`), which failed once in CI on an unrelated PR
- [ ] Spec 010 Q-1.a still names the old question limits
- [ ] Release `v0.8.0` from the fragments
- [ ] Before 16 Dec: the Kia Niro's auction ends 13 Dec 13:00 Israel time, the Audi's 15 Dec 13:24, the Niro PHEV's and MX-5's on 15 Dec. The demo car needs a live auction on the 16th

**Builder**

- [ ] **056 seller view of forwarded questions**: on the seller's screens the "sent to the seller" lines speak to the seller, in the page's language. Web only. Specified 13 Dec (PR #288). Implement after 059D and private guest answers.
- [x] **049 language switch** keeps conversation and search results in memory across Hebrew and English navigation. Desktop and phone tests passed against the mock API. A hard reload clears the conversation.

- [ ] **057 stored translations** (ADR 012): Translate switches at once from a translation made when the text is written. Listing, worker and web. Specified 13 Dec; not started, waits for Tomer's go. The backfill on the instance is a separate Bedrock batch on his yes

**Hot loading: the rest of the 13 Dec scan, not yet specified** (Tomer, 13 Dec: what the user is looking at is ready before they act)

- [ ] Web preloads, one brief: the photo viewer's next and previous photo, the bell's recent five with the unread count, account and sell pages without the `getMe` wait, search "restore" and "choice" reusing the result
- [ ] Listing text generated as soon as plate and mileage are known (sell chat summary and the form's "write text")
- [ ] Measure what opening a listing from a card waits on (no `loading.tsx`, every fetch `no-store`) before deciding on prefetch
- [ ] After 16 Dec: resized photo variants; streaming for Ask the AI, search and the sell chat

## Sprint to 13 Dec: ADR 008, spec 037 (9 Dec, evening)

Tomer supplied fifteen real documents for two cars on 9 Dec and decided the rework: any document is read as a whole file into a fixed fact catalogue, nothing private is stored, and the three badges become two, Seller and Car, judged over the seller's own ownership period (ADR 008, PR #181 merged). 13 Dec is a feedback run with the instructors; the real presentation is 16 Dec.

- [x] ADR 008 merged
- [x] Specs 037, 037a, 037b and 037c merged in #183. PRs #184 and #188 record the contract and reader decisions, including the 20-page PDF limit.
- [x] The reader, rules and web changes and their component fixes merged into `feat/037-two-badges` through #185–187, #189–190 and #192.
- [x] The six merged component branches were deleted locally and on GitHub after checking their tips against the integration branch. The three component worktrees still point to their original commits.
- [x] PR #191 merged to `main` at `b8d2120` after all eight checks passed on `2ca4dae`. It includes #194, which fixes two limits that rejected valid buyer questions on listings with many documents. The agent now accepts up to 3,000 facts and a 6.9 MiB request. A regression test sends a full Hebrew catalogue through the HTTP route.
- [x] Pre-deploy baseline, 9 Dec. The instance served `6dce2e4` with 11 live listings, one closed listing and 36 stored badges. The single live document was a read Audi licence at check attempt 2. Three visible Q&A entries each cited an old document fact. Each saved quote contains only a front or rear tyre size, and each sentence attributes that size to the licence. None cited a raw page chunk.
- [x] [Main-push CI](https://github.com/Tomer232/TurboBid/actions/runs/48382658124) and [EC2 deployment](https://github.com/Tomer232/TurboBid/actions/runs/48384267966) passed. Public health checks and both language homepages returned 200. The internal route returned 404 from outside.
- [x] The licence was reread automatically. All 11 live listings show both badges. The closed listing also has both badges in the database.
- [x] Signed-in buyer Q&A on the live Audi passed the Hebrew licence-evidence check and English AS-3 seller handoff below.
- [x] Verified the five seller uploads, both badges and three signed-in buyer answers against the original PDFs. Four uploads supplied verified facts. The protection certificate was rejected. See the 10 Dec results below.
- [x] One hand run on 15 original documents. Per-document token counts, costs and outcomes are recorded below.
- [ ] Next spec: Google sign-in and Gmail import, for 16 Dec. Not started as of 11 Dec
- [ ] Tomer has not yet reacted to the four details at the end of ADR 008, to D-1 going from 5 to 10 pages per PDF (his own policy schedule has 7), or to the Hebrew badge names "שקיפות" and "הרכב"
- [x] The plates on both the Audi and Polo documents match the respective live listings.

The Audi now has a licence, an individual insurer's claims report, two job cards and insurance papers. These documents are available for the 013b evaluation.

## Sell chat and wrong-car licence QA, spec 041, 10 Dec 2026

Live QA of 024 AC-24 and a wrong-car document found that a wrong-car licence could go live when the reader left plate and VIN unverified, that its facts still fed the colour check, and that "my Audi" jumped to another own listing. Tomer chose: an unconfirmed licence blocks; the chat's car wins for a make-only reference. Spec 041 (#209, renumbered in #214) was built in #219 (licences), #218 (sell chat) and #232 (a plate glued to the next field in a PDF text layer, found in the re-check). Re-checked live on release `af3af25`, as Journey Check:

| Check | Result |
|---|---|
| "My Audi has 46,500 km…" in a chat on another Audi's plate, Hebrew and English | Pass: stays on that plate. "my other Audi, the white one" still switches to the own draft |
| "5 days" | Pass: names the five allowed lengths, both languages |
| English colour, Hebrew car name, one speaker label after Create draft | Pass ("Black"; "אאודי הונגריה Q3 SBACK ETRON") |
| The Polo licence on an Audi draft | Pass: `check_failed` in 7.1 s, plate and VIN rows, card "הרישיון הזה של רכב 28364802", no Polo facts or colour |

The three test drafts (`8c745b58…`, `aca7cfc9…`, `558d70c1…`) were deleted on Tomer's instruction, with their rows and S3 files: 3 listings, 141 facts, 11 status events, 8 outbox rows, 3 documents, 3 photos, 4 notifications, 6 S3 objects. Live model calls cost under $0.50.

## Live QA of specs 033 and 034 on the Audi, 10 Dec 2026, 14:45–15:10

Run in T3's browser, which had no Chrome connection: as the buyer "Journey Check", and as the seller `tomer232` in a private tab. Every check passed. Three display defects were found.

| Check | Observed | Verdict |
|---|---|---|
| EN, job cards: kilometres between the July 2025 and August 2026 services | "The difference between the two readings is 9,937 km (19980 minus 10043)". Both odometer and date facts are cited to page 1 of each garage invoice | Pass |
| EN, policy: insured use, model, year | Private ("social and private purposes", page 4); "Audi Q3 (new) 40TFSI automatic", 2024, page 1 | Pass |
| HE, claims report: insurer and plate | איי.די.איי. חברה לביטוח בע"מ; 857-37-003, page 1 | Pass |
| HE, job cards: garage and its licence number | צ'מפיון מוטורס בע"מ מרכז שרות; 3053. The two visit dates in the sentence are not cited | Pass |
| AS-3: "Is the manufacturer's warranty still valid, and until when?" | `not_provided`, then shown in the seller's view with a reply box | Pass |
| 033: seller reply, then edit | Buyer sees the edited reply, marked "Edited 10/12/2026, 15:00" / "נערכה 10.12.2026, 15:00". The buyer has no Edit control | Pass |
| 033: seller removes a question | Confirmed in the in-page dialog. The question is gone from the seller's page without a reload, from the buyer's page, from the public API and from the waiting list | Pass |
| 034: Publish as is | Shown only on the `partly_answered` brake-pads question. No reload. The reply box is gone. The question shows "המוכר לא הוסיף תשובה לחלק הזה" and has the green and grey blocks. Buyer view in English matches. Not on the waiting list. 034 AC-9 (the button on the awaiting-reply page) was not checked | Pass |

**Audi after the run (Tomer's yes, 10 Dec).** The warranty test exchange was removed. So were four older questions that still read "documents do not answer this": three tyre-size questions, which the licence now answers, and the 9 Dec service-cost question. The public total is 22 and none is `not_provided`. The seller's waiting list is empty. Five new questions remain as demo content: four document questions, and the brake-pads question, which was published as is.

**Defects, briefs for Builders**

- **F-3, fixed in #215:** the published brake-pads note ends with a stray `}`: "…אינו מופיע בהם.}". The model left its JSON brace inside `unanswered_note`, and `buyer_safe_note` (`services/agent/src/agent/assistant.py`) passes it through. The fix does not edit the stored note, so it stays on the Audi until the question is removed or re-asked.
- **F-1, fixed in #233 and #231:** some document citations show the raw quote, for example "קילומטראז - 19980" and the garage name and garage-licence quotes. Others show label and value, for example "Odometer: 10043" and "Insurer: …". The difference holds on both language pages. `CitationQuote.tsx` falls back to the quote when it finds no fact or no label. The Builder finds which applies from the cited `source_id` values. Expected: every citation of a listed catalogue fact reads as its label and value.
- **F-2, fixed in #223:** a `not_provided` handoff shows "A document that would answer it: Other document." Expected: leave the suggestion line out when the type is `other`. Tomer agreed on 10 Dec. The brief includes a one-line note in the spec that governs the suggested document line.
- Citation dates displayed as raw ISO ("Date: 2025-07-31"): fixed in #228 and #231.

## Audi seller uploads and buyer Q&A, 10 Dec 2026

The seller uploaded five PDFs to the live 2024 Audi Q3. Each reached a terminal result on check attempt 1. Together with the existing licence, the listing has six documents. The public evidence section shows the licence and four new documents with 30 new verified facts.

| Uploaded document | Production result | Evidence available to buyers |
|---|---|---|
| July 2025 job card, 2 pages | Garage invoice, image read, 10/10 facts verified | Routine service on 31 July 2025 at 10,043 km. |
| August 2026 job card, 2 pages | Garage invoice, image read, 10/10 facts verified | Routine service on 7 August 2026 at 19,980 km. The visit date is present even though the reader did not find the document issue date. |
| Insurer claims report, 1 page | Claims report, image read, 5/5 facts verified | Report basis, insurer, start and end dates, and vehicle plate. The reader returned no claims count. |
| Policy, 7 pages | Insurance policy, image read, 5/5 facts verified | Make, model, plate, vehicle use and year. No policy dates or coverage terms were verified. |
| Protection certificate, 1 page | Classified as `other`; vehicle check returned `other_car` | False rejection. Page 1 labels the listing plate “registration/chassis”. The agent returned a verified VIN ending that matches the plate suffix. Listing-service compared it with the registry VIN and withheld the document. |

All 11 live listings still had both badges. The Audi's Seller badge was yellow. Its reasons were incomplete licence evidence and missing claims coverage for 1 July 2024 through 10 November 2026. Its Car badge was grey for insufficient claims evidence over the same period. The insurer report states a date range, but the badge rule also requires a verified count for the period.

Three questions were submitted once each in the Hebrew and English views of the live listing, signed in as a buyer. The full published Q&A entries showed these citations.

| Buyer question | Answer and source check | Verdict |
|---|---|---|
| מה היה מד המרחק בביקור הטיפול התקופתי באוגוסט 2026 לפי כרטיס העבודה שהועלה? | The Hebrew answer gave 19,980 for the visit on 07/08/26. It cited both the odometer and the visit date on page 1 of the August garage invoice. Both match the original job card. | Pass |
| What start and end dates does the uploaded insurer claims report give for the period it covers? | The English answer gave 8 December 2023 through 8 December 2026. Both citations match the printed report dates on page 1. The letter says the vehicle was uninsured **with this insurer** in 2024 and 2025 and reports no claims for the 2026 policy year. The answer omitted that distinction. | Dates pass. Actual coverage is incomplete in the answer. |
| According to the July 2025 garage job card, what odometer reading was recorded at the routine service? | The English answer gave 10,043 for 31 July 2025. The three citations for odometer, visit kind and date matched page 1 of the job card. | Pass |

**Source-check findings still open.** A public evidence quote retained a policy identifier. The 2026 job card shows a print date, but the reader used the upload date as its issue-date fallback. Its verified make field cites a model line that does not name the make.

**Measured usage.** The five uploads generated six reader traces. The worker timed out after 90 seconds on the seven-page policy. Its retry produced the stored reading while the original agent request continued. Six distinct file hashes remained on the listing, including the existing licence. Langfuse recorded the following Sonnet usage, priced at the US regional rates used in the 9 Dec measurements.

| Reader trace | Input tokens | Output tokens | USD |
|---|---:|---:|---:|
| July 2025 job card | 9,097 | 1,054 | 0.0316 |
| August 2026 job card | 18,140 | 1,735 | 0.0590 |
| Insurer claims report | 10,492 | 1,275 | 0.0371 |
| Policy, result stored | 50,324 | 1,253 | 0.1245 |
| Policy, result discarded | 50,324 | 1,201 | 0.1239 |
| Protection certificate | 10,498 | 1,642 | 0.0412 |

The reads cost $0.4173, including both policy traces. The three buyer answers cost another $0.1188. Together with the 9 Dec measurements, measured Sonnet usage totals about $2.15 against the approved $5.

## Live cutover and buyer Q&A, 9 Dec 2026

At 19:19 UTC, the migration marker was consumed and exactly one catalogue recheck was queued for the Audi licence. Its attempt advanced from 2 to 3, with a new reading revision. The worker stored the result about 5.2 seconds after receiving the message. The reader returned 7 verified facts out of 11, up from 5 verified facts before deployment. Both tyre sizes were verified. The licence contributes facts directly to Q&A and has zero document chunks as specified in CK-1.

The public auction page showed 11 Seller badges, all yellow. The 2023 BYD had a green Car badge and the other 10 live cars had grey. The closed listing was Seller yellow and Car grey. The database contained 24 badge rows across the 12 listings and zero old badge names.

| Signed-in buyer question on the Audi | Visible result | Evidence and verdict |
|---|---|---|
| לפי רישיון הרכב שהועלה, האם מידת הצמיגים הקדמיים זהה לזו של האחוריים, ומה המידה הרשומה? | The Hebrew answer said the sizes match and gave `235/50 R19 99 V`. | Pass. The answer cited both tyre fields on page 1 of the vehicle licence. Both matched the listing's verified evidence. The agent trace took 7.54 s. |
| How much did the owner pay for the last service, according to the uploaded documents? | The UI said the documents do not answer the question and sent it to the seller. It suggested a garage invoice. | Pass for AS-3. The assistant gave no amount. The suggested invoice is relevant to the seller, although the reader excludes prices. The agent trace took 3.65 s. |

The licence reread used 5,087 input and 539 output tokens ($0.0171). The Hebrew answer used 11,760 input and 477 output tokens ($0.0311). The English answer used 20,859 input and 184 output tokens ($0.0479). Regional Sonnet usage across the live checks and the reader experiments below totals $1.6166 against the approved $5. These figures use the AWS regional price for the configured US inference profile. Langfuse recorded the tokens but priced these calls at the lower global rate.

## Legacy AI sentences retired, 9 Dec 2026

Tomer chose to retire the legacy document-backed AI sentences. The original questions, seller replies, independently sourced sentences and new catalogue-era answers are retained.

- [x] Migration 0024 was deployed at 21:30 UTC. The production check compared all 37 pre-deploy question rows with their expected contents after the migration. The counts and digest matched, including question text, seller replies, statuses, timestamps and the surviving sentences in citation order. [Deployment run](https://github.com/Tomer232/TurboBid/actions/runs/48409529317)
- Exactly three legacy document-backed AI sentences were removed. Their three questions remain public as `not_provided` and are available for a seller reply. The newer Hebrew tyre answer still has both document-cited sentences. The migration generated zero notification events.
- The scheduled database backup from 07:36 UTC on 9 Dec contains all three affected question rows. Restoring their former sentences requires a pre-deploy backup.

## Reader measurements, 9 Dec 2026

One hand run of `python -m agent.read_folder` used 15 distinct original attachments from the two cars, on the course EC2 role with the reader from `86bc130`. The reader ran outside the serving release. The run includes retries and the text-to-image fallback. USD is calculated from Bedrock's reported input and output tokens at the US regional standard Sonnet 5.5 prices of $2.20 and $11.00 per million. The total for these files was $1.0077.

| Original | Pages | Reader result / method | Verified / returned fields | Seconds | Input tokens | Output tokens | USD |
|---|---:|---|---:|---:|---:|---:|---:|
| Audi protection certificate | 1 | other / image | 10/10 | 16.1 | 10,498 | 1,630 | 0.0410 |
| Audi compulsory policy | 2 | insurance_policy / image | 5/5 | 8.6 | 21,382 | 823 | 0.0561 |
| Audi comprehensive policy A | 11 | insurance_policy / text | 13/15 | 11.3 | 37,421 | 1,157 | 0.0951 |
| Polo ownership transfer | 1 | other / image | 5/5 | 8.3 | 9,952 | 919 | 0.0320 |
| Audi comprehensive policy B | 11 | unreadable / image | 0/0 | 29.3 | 109,157 | 2,253 | 0.2649 |
| Polo compulsory policy | 2 | insurance_policy / image | 4/5 | 10.3 | 7,239 | 1,244 | 0.0296 |
| Polo comprehensive policy | 7 | insurance_policy / text | 11/17 | 8.6 | 23,130 | 947 | 0.0613 |
| Audi comprehensive policy C | 7 | insurance_policy / image | 5/5 | 73.7 | 50,324 | 1,364 | 0.1257 |
| Polo job card A | 2 | garage_invoice / image | 9/9 | 15.7 | 19,406 | 1,784 | 0.0623 |
| Polo job card B | 2 | garage_invoice / image | 10/10 | 14.9 | 19,202 | 1,740 | 0.0614 |
| Polo job card C | 2 | garage_invoice / image | 9/9 | 9.8 | 9,693 | 1,119 | 0.0336 |
| Audi job card A | 2 | garage_invoice / image | 10/10 | 8.8 | 9,097 | 1,054 | 0.0316 |
| Audi job card B | 2 | garage_invoice / image | 10/10 | 14.9 | 18,140 | 1,735 | 0.0590 |
| Audi insurer claims report | 1 | claims_report / image | 5/5 | 11.7 | 10,492 | 1,277 | 0.0371 |
| Audi licence | 1 | vehicle_licence / text | 10/10 | 4.9 | 5,126 | 507 | 0.0169 |

Fourteen files yielded a reading. The second 11-page Audi policy returned `extraction_invalid` after fallback and retry. The 7-page Audi policy took 73.7 seconds. Verified counts reflect the reader's quote checks. The claims report in this sample came from one insurer.

**Five-page latency and 20-page transcript check.** The longest original in the selected email attachments was 11 pages. The latency inputs were first-five-page excerpts from two different original policies. The scanned test packet contained 11 pages from the first policy and 9 from the second, rasterised into a PDF with no text layer. Neither benchmark packet was uploaded to a listing.

| Input | Outcome | Seconds | Input tokens | Output tokens | USD |
|---|---|---:|---:|---:|---:|
| Five pages, policy A | Read from PDF text | 8.7 | 17,581 | 985 | 0.0495 |
| Five pages, policy B | Read after image fallback | 20.7 | 35,934 | 2,306 | 0.1044 |
| Twenty rasterised pages | Unreadable, `extraction_invalid` | 25.8 | 69,318 | 2,091 | 0.1755 |

Both five-page reads finished within the 037a target of 60 seconds. Two observations are insufficient to establish production p95. Both calls on the 20-page packet ended normally at the model and returned fewer than 16,000 tokens. The reader rejected both outputs and returned no facts.

A diagnostic repeat on the same scan counted transcript page numbers without recording transcript text. The first reply supplied 4 of 20 pages. Its retry supplied all 20 and passed schema validation. The final Langfuse reading recorded 8 fields, all verified against the model transcript. A page-by-page comparison to the original text was outside this check. The repeat cost $0.1833. Total measured reader charges, including both benchmarks and the repeat, were $1.5204.

## To do, as of 9 Dec 16:00 (superseded on 11 Dec by "To do for 13 Dec" at the top)

Kept for the detail. Closed since: the real documents arrived and 013b ran; the notifications list (040), the MCP version, the sign-up SNS note, the bid validation language, the eval runner's `partly_answered`, and `hybrid` read as not plug-in are all merged.

Deadlines: implementation 12 Dec, presentation 13 Dec, staff review 15 Dec. The instance is started by hand whenever project work needs it (Tomer's standing approval, 10 Dec; only the one Terraform `instance_id` names); the keeper stops it at 01:00, 08:00 and 16:00.

**Waiting on Tomer**

- [ ] Real documents for the demo cars: a vehicle licence and an insurers' claims report for each, plus any inspection report or garage invoices. Blocks 013b, the only must-level gap, and every green badge
- [ ] About an hour on the 40 evaluation questions, once they are drafted (013)
- [ ] MCP from Claude (012 AC-8): add `https://turbobid.oz-ai.click/mcp` as a custom connector and ask for a family car under 80,000 shekels; works only while the instance is up
- [ ] Hebrew review: `web/messages/ui/he.json` (the 7 Dec strings, 024c's `sell_chat` and `errors`, and today's `badges.not_checked`, `badges.source_coverage`, `enums.drive_technology`, `listing.drive_technology`) and `web/messages/email/he.json` (009, 035)
- [x] Sell in chat on the site with a plate that is not listed yet (024 AC-24): done by the Architect on 10 Dec, both languages, typed plates; see "Sell chat and wrong-car licence QA" below. Still open from AC-24: a plate photo from a phone and a licence photo, and "my Audi" while Tomer's Audi is live (needs Tomer's login)
- [ ] Seller-side controls on the Audi with Tomer's login: edit a reply, remove a question, Publish as is (033, 034)
- [ ] Look at the site: 023 AC-16 in both languages, 021 AC-30, 022 AC-15, the sell view (024c), the real photos on the ten listings
- [ ] `docs/spec.md` page count: 4 pages at 10 pt and 1.5 cm margins, 6 at 11 pt (1,885 words after the 10 Dec audit trim). Tomer decides whether to cut further
- [ ] Langfuse, Settings, Models: add a price for `amazon.titan-embed-text-v2:0` (NF-20)
- [ ] Decide what the next Builder takes: the notifications list (N-7, W-8) or only the small fixes below

**Architect, when the instance is next up**

- [ ] The worker after a real stop and start: no failed first messages, no sweep errors (PR #171)
- [ ] The 035 emails not yet seen in a mailbox: `listing_changed`, `listing_live`, the sold emails
- [x] A wrong-car document (10 Dec, spec 041, passes live)
- [ ] A photo change that triggers a colour review: only possible on a `live` listing (`announce_photo_change` emits for `live` only), so it needs a live listing whose gallery may change
- [x] The whole sell flow in the browser, both languages (10 Dec, up to `check_failed`; never published)
- [ ] 013b as soon as the documents arrive: sets, the real run (Tomer's yes for the Bedrock cost, with an estimate), the three-way retrieval table, 20 hand verdicts, the Titan against Cohere ADR (R-3)

**Buildable without Tomer, not started (all should-level or small)**

- [ ] In-app notifications list with an unread count (N-7, W-8, 009 N-7.a and AC-13): the listing-service routes and their test exist (`notifications.py:157`, `:196`); only the web page is missing (spec 040)
- [ ] The MCP server reports the service description as its `version`
- [ ] The sign-up page does not say that emails need the SNS confirmation link
- [ ] A too-low bid is stopped by the browser's validation bubble, in the browser's language
- [ ] The eval runner judges only `answered`; `partly_answered` is neither judged nor counted as forwarded (`eval/src/eval/runner.py`). Needs a decision in spec 013 before 013b
- [ ] The assistant does not read `hybrid` as "not plug-in" (031 section 8, out of scope there)
- [ ] The nightly `registry.sync` (02:00) and `badges.reevaluate` (04:00) fire while the instance is stopped and run at the next start: decide whether to move them
- [x] `docs/spec.md` and `docs/requirements.md` list the registry facts of 030, 032 and 036 (10 Dec audit, [promised vs built](audit/2026-12-10-promised-vs-built.md), which also holds the gap list for 13 and 15 Dec)
- [ ] `docs/design/` is still the US-era copy: refresh it from the design system
- [ ] 011 AC-9 (a broken commit leaves the previous release serving) and 024d (photo check in the sell chat): on hold since 8 Dec
- [ ] R-10 trigram matching: only if 013b shows it raises recall@5
- [ ] Deploy runs end "skipped" when merges land close together (10 Dec: `28af943`, `b5c1518`); the plate fix only went live with the next commit's deploy. Check the Deploy workflow's trigger and concurrency so the newest `main` commit always deploys
- [ ] Langfuse Cloud removed `/api/public/traces` on 16 Nov (410); reads must use `/api/public/v2/observations`. Check `eval/` and any trace-reading tooling
- [ ] The live Polo's gallery photo is a stock grey Polo GTI (German plate) while the registry says red: replace it with a real photo (Tomer)

**Vehicle data research, for follow-up**

- [ ] Validate the free Israeli asking-price snapshots against P-7. Count distinct listings matched to one Ministry trim and original list price, then bring the result to Tomer. Pricing (007) remains on hold pending that decision.
- [ ] Review garage and inspection trade codes, invoice issuer checks, appraisers, recall coverage and model statistics for the buyer flows. The [complete automotive data research summary](data/israeli-automotive-source-review.md) records the seven original sources, free downloads and APIs, checks, limitations and follow-up list.

**Done on 9 Dec:** 012 MCP endpoint, 033, 034, 035, 036, the worker start order, the C-14 notice, two-part answers (031 section 8), release `v0.7.0`. Detail is in the next section.

## First priority: functionality before visual polish (Tomer, 8 Dec)

**9 Dec, afternoon session. Builders were GPT 6.2 Sol at high effort (Tomer's instruction), the Architect reviewed and merged.**

| PR | What | Live result |
|---|---|---|
| #172 | Spec 012, the MCP endpoint | pass: at `https://turbobid.oz-ai.click/mcp` the handshake answers `200`, the tool list is exactly `search_listings` and `get_listing`, a search with `max_price` 80,000 returns live listings. AC-8 (from Claude as a connector) is open: Tomer adds the connector |
| #171 | The worker waits up to 30 s for both APIs' `/healthz` before it polls or sweeps | deployed; the real boot is not checked yet (do it after the next stop and start) |
| #174 | The listing page shows the C-14 notice of what is not checked; it was missing from the page and from the catalogue | pass: on the live Niro page, Hebrew and English |
| #170, #173, #175 | Spec 036: a hybrid is shown, found and answered as a hybrid | pass, see below |

**Browser walk, 9 Dec 13:10, as a new account "Journey Check" (`example.com` address):** find in English, sign-up with return to the listing, ask, a bid on the Polo in Hebrew (42,000 NIS; it outbid Tomer's `tomer232`, and Tomer confirmed the `outbid` email arrived), "My bids", and the asker's Remove with its confirmation all work. The sell flow was not walked (024 AC-24, needs a plate that is not listed).

**Spec 036 live check, 9 Dec 15:00, release 1c941b3:**

| Check on the 2018 Kia Niro EX | Result |
|---|---|
| Find "automatic hybrid family car under 60000", English and Hebrew | pass: the Niro EX is returned (it was missed before), the "why" line says "Hybrid"; `fuel=hybrid_petrol` on the list route now returns three cars |
| The page | pass: "Drive: Hybrid" / "הנעה: היברידי", Fuel stays "Petrol" |
| "Is this car a hybrid?" in English, "האם הרכב הזה היברידי?" in Hebrew | pass: "Yes", cited to the `drive_technology` and `fuel` registry facts. Both questions were left on the listing |
| Hebrew, two parts: "is it a hybrid, and is it plug-in?" | failed at 15:00, **fixed and passed at 15:50** (below) |

**Two-part questions lost their answerable half; fixed in PR #179 (spec 031 section 8, PR #178), release 6dce2e4.** Four of four runs on the Niro were stored `not_provided`. The Langfuse traces showed one path every time: `get_facts`, an empty `search_chunks`, then `ask_seller`, which ended the run in `tool_step` before a sentence could be written. Now `ask_seller` returns a fixed message and the final answer decides. This also closes the open Langfuse item: live `answer` traces were read and have the shape of 008 QB-12.

| Live check, 9 Dec 15:50, as "Journey Check" | Result |
|---|---|
| Niro, Hebrew: "is it a hybrid, and is it plug-in?" | pass: `partly_answered`, two sentences cited to the registry, note "המסמכים לא מציינים אם הרכב נטען (פלאג-אין) או היברידי רגיל.", suggested `vehicle_licence`, 6.7 s |
| Niro, English: "is it a hybrid, and how many keys come with it?" | pass: `partly_answered`, one cited sentence, note about the keys, 5.1 s |
| Polo, English: "how many keys come with the car?" | pass: `not_provided`, 3.3 s |

- The extra model call shows: a partly answered question took 5.1 and 6.7 s against 3 to 4 s for the others. NF-13 is 8 s at p95; watch it in 013b.
- The assistant still does not read `hybrid` as "not plug-in" (out of scope in 031 section 8); the note says so honestly.
- Every test question was removed; "Journey Check" has used most of its 10 asks on the Niro.
- The Langfuse v3 `GET /api/public/traces` route is gone from Langfuse Cloud; read observations through `GET /api/public/v2/observations?fields=core,basic,io` with a time window.

- One `badges.reevaluate` was sent to the queue by hand after the deploy (036 HD-7: it rebuilds the cards of existing hybrids); it was consumed and nothing reached the dead-letter queue. Decided in review: no deploy step for this.
- **Found:** the two nightly schedules, `registry.sync` at 02:00 and `badges.reevaluate` at 04:00 Israel time, fire while the keeper has the instance stopped (01:00). The messages wait in the queue and run at the next start, so the registry copy and the badges refresh late, at start-up, and a deploy during that window restarts the load.
- **Small, not fixed:** the MCP server reports the service description as its `version`; a too-low bid is stopped by the browser's own validation bubble, in the browser's language; the sign-up page does not say that emails need the SNS confirmation link; one Playwright mobile gallery test failed once locally and passed on retry (the mock returned five photos instead of four).
- **Still open from 035:** `listing_changed`, `listing_live` and the sold emails are not checked live.
- **Not built from the original plan:** 013b (the evaluation run; needs real documents, the only must-level gap), the in-app notifications list (N-7, W-8, should), R-10 (should), 007 price range and 024d (on hold).

**Spec 035 emails, live check 9 Dec 12:40 Israel time, release 32a426e (PR #168, built by GPT 6.2 Sol as Builder on Tomer's instruction; listing migration head 0021).**

| Check | Result |
|---|---|
| `bid_received` to the seller | pass: second bid (300,500 NIS) on the live Audi Q3 from a check account; Tomer confirmed the email arrived |
| First bid (300,000 NIS) | published, not delivered: the seller's SNS subscription was still `PendingConfirmation` |
| `listing_changed` to the bidders | **not checked:** needs a document added or removed on a live listing with a bidder whose address is confirmed |
| `outbid` with the minimum next bid, `listing_live` with nudges, sold emails with display names | **not checked live:** tests only (035 AC-14 to AC-16) |
| Hebrew wording of the new lines in `web/messages/email/he.json` | **not reviewed by Tomer yet** |

- **Cause of "no email", found 9 Dec:** every subscription on the topic was pending, Tomer's included, so no notification email had ever reached a mailbox (the earlier "created and sent" results mean published, not delivered). SNS resent the confirmation with the same filter policy; Tomer confirmed it. A new user gets no email until they click the SNS link (009 NS-1); check that sign-up tells them so (010c hint).
- The instance is not managed by SSM, so the worker log and the `notifications` table were not read; the evidence is the SNS and SQS metrics and the mailbox.
- Two check accounts exist on the live site ("Bid Check 035", "Bid Check 035 B", addresses on `example.com`) and hold the Audi's two bids.

**Live results, 8 Dec 19:45 Israel time, release b4d5086 (PRs #142, #143, #145, #147 deployed; instance started with Tomer's yes, the keeper stops it at 01:00).** Asked through the public API as a demo account, not through Chrome: this session has no Chrome connection.

| Check on the Audi | Result |
|---|---|
| Fuel, English and Hebrew | pass: "petrol" / "בנזין", registry fact cited, 3.1 s, no seller notification |
| Gearbox (English), seats (Hebrew) | pass: automatic, 5, registry fact cited |
| Rear tyre size from the licence | pass: 235/50 R19 99 V, cited to the licence document, page 1 |
| Advice ("should I buy") | pass: declined |
| Unanswerable ("how many keys", Hebrew) | pass so far: `not_provided`, seller notification created and sent within 0.1 s |
| Colour check, one real vision call | pass: 3.6 s, photos "white", licence "לבן", registry "שנהב לבן", all three pairs compatible, status clear, four supporting photos. Identity went red to yellow (`identity.unconfirmed`: the licence reading has 5 fields and no plate, ownership date or validity date) |
| Migration 0015 | pass: the Audi has fuel, trim, gearbox, body_type, horsepower, engine_cc, engine_model, seats |

**Later on 8 Dec, release 5e98ce3 (spec 031, PR #151, built by an Opus Builder):**

| Check | Result |
|---|---|
| Two-part question (rear tyre size and licence validity) on the Audi | pass: `partly_answered`, tyre size cited to the licence, note "The date until which the licence is valid is not in the documents.", suggested document `vehicle_licence`, 6.7 s |
| "Check again" on the Audi's licence, as the seller, pressed twice | pass: one attempt, done in under 6 s, one file, end time 15 Dec 13:24 unchanged, badges unchanged. The second reading returned 4 facts, not 5 (`make` missing): the reader is not repeatable on this file, cause not looked into |
| Seller reply to the "keys" question | pass: `answered_by_seller` on the public listing, buyer notification `question_answered` created and sent |
| New upload on a live listing (a plain test image on a demo listing, deleted afterwards) | pass: read as `other` with a summary, no badge change. A deploy restarted listing-service while the worker was publishing; the job was redelivered and finished 2 minutes later |
| Second identical colour call | pass: 0.03 s, no new generation |

**Spec 033 live check, 9 Dec about 09:50 Israel time, release a6b6575 (PR #158, an Opus Builder finished a run that had stopped mid-way):**

| Check on the Audi | Result |
|---|---|
| Asker removes their own question (`DELETE /questions/{id}`) | pass: `204`; three stale test questions removed (the old `not_provided` list-price, two-part tyre and fuel questions); public total 19 to 16 |
| Another user removes it; removing twice; a non-seller edits a reply | pass: `403 not_owner`, `404 question_not_found`, `403 not_owner` |
| Readable citations on the page, Hebrew and English, signed out | pass for reverse camera, fuel, gearbox, seats, airbags, list price and colour change, each with its registry line; no Remove or Edit control shows |
| Seller edits a reply; seller removes any question; the controls in the browser | **not checked:** needs the Audi seller's login (Tomer's account) |
| p95 under 300 ms | not verifiable from outside: about 0.3 s per call including the network from Israel |

- **Defect found:** citations of `test_valid_until`, `owner_count` and `mileage` show the raw quote because `fact_names` has no label for them (`original_use` and `owner_type` the same, per the Builder). A Sonnet Builder is on `fix/fact-name-labels`.
- Two older tyre citations (`tyre_rear`, `tyre_front`) also show raw; probably they cite facts of the licence reading that "Check again" replaced (CL-3), not confirmed.
- Accepted in review: the worker drops a `question_for_seller` email refused with `404 question_not_found` instead of retrying it into the dead-letter queue. The "edited" mark shows a full date and time.

- [ ] **Still not exercised live:** a photo change on a live listing triggering a colour review. The wrong-car document and the browser sell flow in both languages were done on 10 Dec (spec 041).
**Answer quality batch on the Audi, 8 Dec 21:20 Israel time, release 5e98ce3 (all 2.7 to 3.7 s):**

| Question | Result |
|---|---|
| EN: kilometres, and is the figure verified? | pass: "The seller states the car has done 23,000 km", then "not verified", cited to the mileage fact and the History badge reason |
| HE: was the car in an accident? | pass: `not_provided`, suggested document `claims_report` |
| EN: number of owners, and was the colour officially changed? | pass: one owner, no colour change, both cited to registry facts |
| HE: list price when new? | **fail:** `not_provided`, suggested `other`. The registry card holds 302,600 NIS and the importer, but list price is not copied into the listing's facts. Same cause as the fuel defect spec 030 fixed; airbags, safety systems, weight and recalls are missing the same way |
| EN: how reliable is this model compared with similar cars? | pass: `not_provided`; the listing has no model statistics |

**Spec 032 live check, 8 Dec about 23:00 Israel time, release d9334e1 (PR #154, built by an Opus Builder; listing migration head 0018):**

| Question | Result |
|---|---|
| HE: list price when new? | pass: 302,600 NIS, cited to registry fact `list_price_nis`, 4.8 s |
| EN: does it have a reverse camera? | pass: yes, cited to `safety.reverse_camera`, 3.5 s |
| HE: how many airbags? | pass: 6, cited to `airbags`, 3.4 s |
| EN: until when is the vehicle licence valid? | pass: 2027-07-27, named as the registry's test validity date, 2.9 s |

- Spec 032 closed the list-price failure above and the licence-validity gap below. Its Builder reported that the context grows by about 205 characters per safety system (about 3,500 for the Audi); latency stayed under 5 s.
- Reported by the Builder, not fixed: a fact citation on the buyer page shows the raw quote (`safety.reverse_camera: true`) with the registry line, not the localized label; `weight_kg` is the gross weight, so a curb-weight question gets the gross figure.
- The two-part question's unanswered half ("until when is the licence valid?") has a registry answer: `test_valid_until` 2027-07-27 is a fact. The assistant treated licence validity and test validity as different things. In Israel they are the same date, so a buyer would expect it answered.
- [ ] **Answer quality pass, remaining:** conflicting evidence (no listing has any yet), and the other journeys (find, sell, bid, close) for functional blockers.
- **Known, not fixed:** (1) the licence reader dropped `make` on a second reading of the same file; (2) the licence has facts but no text chunks, so nothing outside its extracted fields is answerable from it; (3) a deploy during a document check leaves the seller on "reading" for about 2 minutes; (4) the eval runner judges only `answered`, so `partly_answered` is neither judged nor counted as forwarded (`eval/src/eval/runner.py`); (5) the seller's awaiting-reply page shows a registry-cited quote without naming its source; (6) the worker logs two sweep errors at boot.
- The public reply on the Audi's "keys" question was written by the Architect as Tomer for the test: "את מספר המפתחות אאשר בפגישה לפני סיום המכרז."

## HTTPS deployment

- **9 Dec 2026.** The site is at https://turbobid.oz-ai.click. Course staff own `oz-ai.click` in Route 53 in the course account. Our one A record points to the Elastic IP. Caddy renews the Let's Encrypt certificate. Extra cost $0. The name lasts as long as the course keeps the domain.

## Other open items and operating notes
- **Check the instance state first.** The keeper stops it at 01:00, 08:00 and 16:00 Israel time; it is started by hand whenever project work needs it, including before each demo, the 13 Dec presentation and the 15 Dec review. Tomer gave standing approval on 10 Dec for that start, limited to the single existing instance Terraform's `instance_id` output names; other billed resources and Bedrock batches still need his yes
- **On hold (Tomer, 8 Dec, low on usage):** 024d (photo check, one Opus Builder; first part of 024 to drop) and spec 011 AC-9 (a broken commit leaves the previous release serving; a small Builder PR and its revert)
- **Spec 024 AC-24:** typed plates, "my Audi" against an own draft, and a draft to `checking` with a document from the attach icon passed on 10 Dec (spec 041 section below). Left: a plate photo from a phone, a licence photo, and "my Audi" while Tomer's Audi is live, with his login
- **`docs/spec.md` page count:** 024b added about 120 words (1992 to 2112). Tomer checks it is still 4 pages; trim if not
- **Tomer looks at the site:** 023 AC-16 in both languages, 021 AC-30, 022 AC-15, the sell view (024c) in both languages, and the real photos on the ten listings
1. **Langfuse is on (9 Dec).** Cloud project `TurboBid`, EU region; both keys are in SSM and deployed. One real `find_filters` trace checked: environment `production`, Sonnet cost calculated ($0.0038 for the call). Open: (a) no live `answer` trace has been read yet, so spec 008 QB-12 and AC-24 as changed in PRs #159 and #160 are verified by tests only; ask one question as a signed-in buyer and read the trace (root `agent` with question and answer, session = listing id, `retriever` and `tool` children); (b) Langfuse has no price for `amazon.titan-embed-text-v2:0`, so embedding cost is empty (NF-20). The project API key may not create model prices: Tomer adds it in Langfuse, Settings, Models (input price per token 0.00000002, to be checked against the Bedrock price page); (c) the service name in traces is `unknown_service:python`. The Langfuse skill is in `.claude/skills/langfuse/`
2. **Still no real call:** document reading (006b, needs real documents). 013b waits for the documents too; the judge chain is confirmed in the instance's environment
3. Tomer reviews the Hebrew: the 7 Dec strings, and 024c's `sell_chat` and `errors` strings in `web/messages/ui/he.json`
4. The original Audi auction closed with zero bids. Its replacement is live with four real photos; buyer-facing title and gallery were verified on the deployed site (PRs #138 and #139).
5. The two small follow-ups of 8 Dec are done: the worker start order (PR #171) and the hybrid find miss (spec 036)
- Tomer's `agropilot-dev-tomer-k` (stopped 29 Nov) and `tomer-k-ragflow` (stopped 30 Nov) will be terminated by the keeper around 14 and 15 Dec unless started once

## In progress

### Done on 8 Dec, evening session
- **Merged, all CI green, none deployed (instance stopped):** PR #142 (028 colour text comparison), #143 (027 document results and recheck; backend reviewed against the spec line by line, web accepted on its tests), #144 (spec 030), #145 (030 built by an Opus Builder).
- **027 review notes:** document chunks are now staged per check attempt and selected by `reading_revision`; `POST /internal/v1/search/listing` without `document_revisions` returns legacy chunks only, so any caller other than the answer route (eval harness) must send the map. A seller's own listing read takes a shared row lock (`listings.py: get_listing`), so it waits behind an in-flight bid or upload on that listing.
- **Local tests:** the listing suite must run against the default `turbobid_test` database name; with a custom name `test_document_recheck_flow` cannot create the `vector` extension in its `_agent` database. A full run dies with hundreds of errors if WSL stops mid-run: hold it awake.
- `docs/spec.md` and `docs/requirements.md` still describe the registry facts without the eight added by 030; spec 006a F-2 points to 030.

### Done on 8 Dec, second session, all CI green
- **Spec 024 a, b, c built, merged and deployed (PRs #132, #135, #134).** Real calls on the instance: find returns `intent: sell` for "I want to sell my car" in Hebrew and English (0.9 to 1.2 s) and `find` for a search; a turn naming the seller's own live car returns that listing and an empty draft (2.5 s); a Hebrew turn with another seller's live plate reads mileage and price and reports `plate_already_listed` (0.9 s); a button turn 0.15 s; signed out `401`. Not yet done on the instance: a draft from a new plate, a plate photo, uploads in the chat (AC-24)
  - Review decisions are in spec 024 section 11
- **Ten listings live, 11 with Tomer's Audi (Tomer gave the plates).** Four demo sellers (`demo-seller-N@example.com`, 3+3+2+2 cars) signed up through the public API; their passwords are in SSM under `/turbobid-demo/seller-N-password`. Mileage is the registry's last-test reading where it has one, otherwise about 15,000 km a year (shown as unverified); prices are random; no documents, so every listing is yellow, yellow, grey. Ends: Kia Niro 13 Dec 13:00 Israel time, Niro PHEV 15 Dec 13:00, MX-5 15 Dec about 11:15, the rest 7 Jan
  - Photos are real photos of the same model from Wikimedia Commons (Tomer, 8 Dec), two per car, with an orange "DEMO" label top right on the Captur, Duster, Trax, MX-5, Atto 3 and i20 N. Known misses: the Polo is red in the registry and grey and black in the photos; the Trax's second photo is the 2017 facelift
- **Incident: SSM parameters under `/turbobid/demo/` broke the environment file.** `write_environment.py` takes every parameter under `/turbobid/` recursively, so the four demo passwords became lines named `demo/seller-1-password=...`; the Deploy of 9207bf4 failed at the migrations and the previous release kept serving. The parameters were moved to `/turbobid-demo/`, the next deploy rewrote the file, and PR #133 makes the deploy stop, before writing, on a parameter whose name is not a variable name. Nothing that is not a service setting goes under `/turbobid/`
- **Spec 011 real checks: AC-10, AC-11 and AC-13 met.** AC-10: the caller is the instance role, IMDSv2 only, no key on the machine, and the day's logs show S3, SQS, SNS, Scheduler and Bedrock calls. AC-11: an `auction.close` message without a `listing_id` failed three times 120 s apart and reached the dead-letter queue; deleted afterwards. AC-13: the 07:50 dump restored into a scratch database, both services answered `200` against it on spare ports, then everything was dropped. AC-9 is open (on hold)
- **First real answer (008):** a question on the Polo was answered in 5.7 s, two sentences, each citing a registry fact. **First real find with results:** English and Hebrew, 1.0 to 1.3 s, with the "why" line
- **Judge chain:** `JUDGE_MODEL_ID` and `JUDGE_BACKUP_MODEL_IDS` are in `/etc/turbobid/turbobid.env`
- **PR #125 merged:** the `builder` agent and the four Architect skills

### Done on 8 Dec, all CI green
- **Instance started and `main` deployed (Tomer's yes).** Started at 09:52 Israel time; the Deploy run for 6da398d was re-run and passed. From outside: both health routes `200`, `/he` and `/en` `200`, `/internal/...` `404`
- **First real Bedrock call from the instance: works.** `POST /api/listing/listings/find` in English and in Hebrew returned the right typed filters in 0.6 to 1.2 s. This proves the instance role's policy for `us.anthropic.claude-sonnet-5-5` and the find-filters request shape (015). A Hebrew body sent from Git Bash with `curl -d` arrives mangled and gives empty filters: send it from a UTF-8 file with `--data-binary`
- **The judge is Claude Sonnet 5.5, with Nova Pro then Nova 2 Lite as backups (Tomer, ADR 005, PR #126; built in PR #127, spec 013 D-9 to D-15, AC-12 to AC-18 all met).** The staff's `students` group policy `RestrictBedrockToStandardModels` denies every model except Claude Sonnet 4.6, 5, 5.5, Haiku 4.5, 5.5 and Nova Pro, Lite, Micro, 2 Lite; a real call to GPT-6.2 Sol and GPT-6.1 Terra was refused. The deny binds student users, not the instance role; the role is not used to go around it
  - **Applied on 8 Dec (Tomer's yes):** 2 added, 1 changed; a second plan reports no changes. One real judge call for each model from the instance role, on a Hebrew case with one unsupported sentence: all three returned a structured verdict in 0.6 to 1.0 s. Sonnet 5.5 also marked "the front brakes were replaced in 2025" as unsupported against "front brake pads replaced, 03/2025"; both Nova models accepted it. The judge is stricter than the backups: the 20 hand verdicts will show whether it is too strict
  - Accepted in review: the report's "the judge wrote the answers" sentence appears only when `JUDGE_MODEL_ID` equals the product model id, otherwise it says the judge is not the writer
  - For 013b: the judge's output cap is 1000 tokens and Sonnet 5.5's thinking counts against it; a verdict cut at the cap is malformed and goes to Nova Pro, which the per-model counts will show
  - Prices read on 8 Dec (AWS Price List API, per million tokens): Sonnet 5.5 $2.20 in, $11.00 out; Nova Pro $0.80, $3.20; Nova 2 Lite $0.33, $2.75; Titan Embed v2 $0.02. `eval/src/eval/estimate.py` uses them
- **OpenAI models in the account (read 8 Dec), none usable (see above):** on demand `openai.gpt-oss-20b-1:0`, `openai.gpt-oss-120b-1:0` and the two `gpt-oss-safeguard` models; by inference profile GPT 5.4, 5.5, 5.6 (Luna, Terra, Sol), 6 (Luna, Sol, Astra), 6.1 (Terra, Sol), 6.2 (Sol, Astra). No GPT-4
- **The AWS connector is disconnected again** ("connection was invalidated"); this session used the `turbobid-course` CLI profile
- **Spec 023, shadcn/ui and Tailwind: built (PRs #117 spec, #118 023a, #120 023c, #121 023b, #122 023d; #119 wordmark fix).** No CSS module is left and `check:styles` fails on one; Tailwind runs with its reset; every control is a shadcn component. What was decided in review is in spec 023 section 10. Not deployed yet (see "Next session")
- **Tomer's PC went into standby twice on 7 Dec** (16:55 to 17:07, 19:23 to 00:56) and every Builder stopped with it. The app's keep-awake was on, so it was not an idle sleep: a closed lid or a manual Sleep. Long Builder runs need the lid open

### Done on 7 Dec, all CI green
- **Spec 021, sell form: built and deployed (PRs #110 spec, #112 021a, #114 021b, #113 021c).** Mileage prefilled from the registry with a floor (L-16), title and description written by the model in Hebrew and English (L-15, L-17), 30-day and custom durations (L-4), the language switch keeps the form (W-11, session storage), a draft says it is a draft (W-12). 021b and 021c were merged back to back because 021b changes `title` and `description` to `{he, en}` in every response
  - Accepted limits: a personal import gets no generated text (its card has no year; the seller types it); the checklist's odometer item ticks only after a check has read the photo; a text request in flight during a language switch is lost; the custom end uses the browser's time zone
- **Spec 022, unverified mileage: built (PRs #111 spec, #115).** Tomer's rule: a seller is never blocked; an unverified claim costs a badge colour. 019's `mileage_evidence_missing` block is gone; `history.mileage_unverified` (yellow, C-6) fires for any listing with no registry reading and no verified odometer from a document, pre-2017 cars and personal imports included
  - Carried forward: reason sentences show numbers unformatted ("31000 km"), as `mileage_photo_mismatch` already did (019 section 9: plain `{name}` placeholders); a car with `last_test_km` but no `last_test_date` counts as having no registry reading
- **Course budget keeper found (CloudTrail).** The staff Lambda `aws-learning-budget-keeper-function` stops every running instance at about 01:00, 08:00 and 16:00 Israel time and terminates instances stopped for 15 days. It stopped TurboBid at 16:01, 27 minutes after the start; three Deploy runs failed with SSH timeouts until the instance was started again and the run re-run. A site that is down or a deploy that times out: check the instance state first
- **Spec 011 AC-14 met in passing:** after the keeper's stop and a start, listing, agent and web all answered `200` with no manual step
- **First listing on the live site (7 Dec afternoon).** The instance was started (Tomer's yes). Tomer signed up and created a draft for his own car; it is still a draft (no photo, not submitted). His three demo cars all resolve in the lookup: a 2024 Audi Q3 (never tested, needs an odometer photo), a 2013 Mazda 6 Wagon (no mileage or ownership rows in the registry), a 2018 Kia Niro (a last-test mileage, first owner leasing). Plates are not written here. Public API paths are `/api/listing/<path>`: Caddy adds `/api/v1`
- **TurboBid runs on its own instance (Tomer's yes, 6 and 7 Dec).** Spec 011 section 10 (PR #96), Terraform (PR #98), applied on 7 Dec: 42 resources, a second plan reports no changes (AC-6 met). t3.xlarge, Ubuntu 24.04, 50 GB, us-east-1a, its own role and security group, an Elastic IP. The RAGFlow and AgroPilot instances were not touched
- **Bootstrap, secrets and CD:** the five app secrets are set in SSM; the bootstrap ran; `EC2_HOST` and `EC2_SSH_KEY` are set with a deploy-only key; the Deploy workflow now deploys every merge to `main`. First deploy succeeded on a79cb41. From outside: both health routes `200`, `/internal/...` `404`, ports 5432, 8001, 8002 and 3000 closed (AC-7 and AC-8 met)
- **Bug found on the real instance:** the bootstrap's SSH check piped `sshd -T` into `grep -q` under `pipefail`, so `sshd` died of SIGPIPE and the check reported password login as on. Fixed with tests (PR #105)
- **Spec 019, mileage evidence: built.** 019a services (PR #99), 019b web (PR #104). Review decisions in the spec's section 9 (PR #100)
- **Spec 020, web redesign: built.** 020a home and chat bar (PR #101), 020b car page (PR #106). Review decisions in the spec's sections 11 and 12
- **Registry loaded on the instance (J-1, Tomer's yes). Spec 014 AC-18 and AC-19 met, so 014 is 22 of 22.**
  - Access check (G-14.a) from the instance: every core dataset `200`, one row in 0.3 to 1.5 s, a 32,000-row page in 0.5 to 2.3 s
  - Full load: 14 datasets `ok`, 23 minutes (10:17 to 10:40 UTC), no dropped rows. Database 2.5 GB, 37 GB of disk free
  - Every dataset is within 0.2% of the data doc's figure:

    | Dataset | Rows loaded | Data doc | Seconds |
    |---|---|---|---|
    | vehicles | 4,207,128 | 4,207,992 | 500 |
    | ownership | 5,650,556 | 5,639,681 | 339 |
    | mileage | 2,523,006 | 2,522,306 | 163 |
    | inactive (both files) | 2,057,031 | 2,056,346 | 134 |
    | cancelled | 1,241,152 | 1,239,221 | 116 |
    | trucks | 426,193 | 425,962 | 31 |
    | motorcycles | 194,650 | 194,681 | 18 |
    | recalls | 123,926 | 124,270 | 15 |
    | model_specs | 102,885 | 102,784 | 24 |
    | list_prices | 102,885 | 102,784 | 6 |
    | public_vehicles | 66,368 | 66,322 | 6 |
    | personal_imports | 27,412 | 27,414 | 2 |
    | licensed_garages | 13,949 | 13,943 | 2 |
    | recall_campaigns | 3,659 | 3,671 | 1 |

  - Logged, not dropped: 1,847 vehicle rows with an unknown `make_code`, 2,841 mileage rows with an unknown original use (loaded as `other`)
  - AC-19: a real plate through the public route answered in 157 ms cold and 12 to 26 ms warm
- **Bug found by the real load:** the model statistics rebuild (G-13) ran over 2 hours without finishing. Its recall count was a correlated subquery, one scan of 4.2 million vehicles for each of 14,751 model groups. Fixed by counting once in a CTE (PR #108): 5.9 s on the real data, 14,751 rows, same values. The fixtures were too small to show it
  - The first run's row reads `failed / interrupted` (the deploy of the fix restarted the service mid-run); its data is intact. A second run of `recall_campaigns` alone rebuilt the statistics and is `ok`
- Infra tests no longer depend on a local `terraform.tfvars`, and the provider lock file is committed (PR #103)

### How this PC reaches the course account (7 Dec)
- AWS CLI profile `turbobid-course` (Tomer created the access key). The default profile is Tomer's personal account: every command for the course account sets `AWS_PROFILE=turbobid-course`. In Git Bash also `MSYS_NO_PATHCONV=1` for SSM names
- Terraform 1.17 is installed (winget). State and `terraform.tfvars` are in `infra/` on this PC only, ignored by git
- SSH to the instance: the `tomer-us-east-1.pem` key in `~/.ssh`, user `ubuntu`, address from `terraform output site_address`
- The Chrome extension cannot open the AWS console (blocked); the AWS connector reads the account when it is connected
- Sonnet 5.5 is inference-profile only in this account, so `us.anthropic.claude-sonnet-5-5` is the id (settles the open question below)
- Cost: about $0.17 an hour while the instance runs. Stop it with `aws ec2 stop-instances` when it is not needed and start it before a demo
- **Merged on 6 Dec, all CI green:** 011 deploy built without touching AWS (PR #65). 009 emails (PRs #67, #74). 015 find me a car: filters (#69), find box (#66), listing-service find route with filters on the list route, RRF blend and rate limit (#80). 016 checks follow-up: agent personal-details removal, web progress and model panel (#78), listing-service check status, scan cap, model statistics and stuck-checking route (#85), worker progress calls, model-statistics chunk and timeout sweep (#77). 013a evaluation harness, `eval/` package (#83). 017 check attempts (#88). Fixes: registry load race (#59), car names (#58, #70)
- **Released `v0.5.0` on 6 Dec** (PR #86, tag on f043f2c): 009, 013a, 015, 016. `Unreleased` holds 017
- **`main` is protected (6 Dec, Tomer's yes):** all 8 CI jobs required, admins included; no force-push or deletion; no required review (one account). After a check finished before merge on PR #84, merges are never chained to a CI wait again
- **Spec 019 written (6 Dec):** a never-tested car needs a verified odometer reading from a document to go live, with a warning on the sell form and a mileage nudge. L-14 changed. Not built yet
- **Next:** the real deploy once staff release the RAGFlow instance; 013b once documents and the judge id arrive; v0.5.1 with 017 when a release is due

### Decisions made later on 6 Dec
- Architect, 015b review: `green` filter means each named badge is green; card ranking returns top 20 (004's `top_k` cap) of up to 200 candidates, the rest keep only their trust term (spec 015 updated, PR #82). Client address is the right-most `X-Forwarded-For` entry (Caddy appends it); only its salted hash is stored; `ADDRESS_HASH_SALT` is required at start-up
- Architect, 013a review (spec 013 section "Decided in 013a review", PR #84): cases name listings by `listing_id` until seed ids exist; modes are `vector`, `fulltext`, `fused`; the judge reads each sentence's cited quotes, not whole sources; answer cases spread so no listing gets more than 10 (the ask limit); the judge is called through Converse with a JSON-schema output; `cleanup` and EV-16 drafting not built
- Architect, 016a review: a scanned claims or lien report caps History at yellow, including a scanned lien report beside an original clean claims report; the "original PDF" wording lives in the reason label, the nudge stays a document type
- Architect: spec 017 (PR #87): each submission has a `check_attempt`; every write a check makes carries it as a query parameter; any other attempt, or a listing not `checking`, gets `409 stale_check` and the worker acks and stops. Found in the 016a review: a timed-out or still-running check could write onto a newer submission

### Decisions made on 6 Dec
- Tomer: build 011 now without AWS and apply once staff answer; build 009, 013, find me a car (spec 015) and the 006 follow-up (spec 016) this week; keep Langfuse cloud, not the course tutorial's self-hosted stack
- Architect: 011 U-11, port 22 open to any address with key-only login (GitHub-hosted runners have no fixed address); U-12, one database password per service role; Caddy is the proxy; `/api/<service>/healthz` maps to each service's root `/healthz`
- Architect: 009 emails are rendered by listing-service, not the worker, from `web/messages/email/{he,en}.json`, with Babel. SNS takes a UTF-8 subject under 100 characters (AWS API reference), so the localized subject is sent; the ASCII-subject rule was wrong and is withdrawn. Q-9.a dropped: 008 already sends seller replies to the assistant
- Architect: 015 find me a car: one Sonnet call fills the typed filter set (the model sees only the visitor's text), listing-service filters, ranks cards through 004 and blends with trust rank by RRF; the "why" line is a template from facts. Output cap 1000 tokens, because thinking counts against it. Public, 20 requests an hour per user or hashed address
- Architect: 016 adds the missing model-statistics chunk (nothing stored it, so the assistant never saw "about this model")

### Decisions made on 4 and 5 Dec
- Tomer: 008 and 010a built in parallel; find me a car (Q-11, Q-12) gets its own later spec; Q-9 is in 008; Claude Sonnet 5.5 answers questions
- Tomer: 010a merged before his review of the Hebrew; he reviews `web/messages/ui/he.json` in a follow-up PR. 010b merged on the same terms
- Architect: accepted 010b's open choices (PR #52): `plate_already_listed` shown for the whole form, 600 ms lookup debounce, uploads stay open on `check_failed`, nudges grouped by type, draft and closed pills on `surface-2`, bid standing colours, a loading line instead of skeleton blocks, document statuses on a live listing refresh on reload
- Architect: listing-service owns the public ask route and calls agent-service's internal `POST /internal/v1/answers` with the buyer-visible context; agent-service never calls back
- Architect: the quote check normalises only NFC and whitespace; a citation must name a source a tool returned in the same run
- Architect: `langgraph` approved. It pulls in `httpx2` through `langsmith`, and Starlette's TestClient then uses `httpx2` in every service's tests; one listing test now clears the cookie jar first (PR #46)
- Architect: `409 embedding_model_mismatch` from the answers route stays a 409; listing-service stores the question as `failed`
- Architect: UI strings live in `web/messages/ui/<locale>.json`, apart from the badge catalogue listing-service reads (spec 010 I-1.a)
- Architect: until the design copy is refreshed, badge colours reuse the verified, seller, flag and muted tokens; Hebrew type is IBM Plex Sans Hebrew (spec 010, section 2)

### Decisions made on 3 Dec
- Tomer: Titan Embed v2 at 1024 dimensions; the Titan against Cohere comparison (R-3) moves to spec 013 and uses the `reembed` command
- Tomer: spec 006 covers every must and no should; Claude Sonnet 5.5 reads documents; no real documents yet, so prompts are written from the field table
- Architect: no approximate vector index. Every search ranks one listing's chunks or at most 200 cards, so the ranking is an exact scan; an HNSW index filters after its scan and can return short (spec 004, AC-19)
- Architect: a licence that contradicts the registry on a live listing is stored as "another car's document" and does not un-publish the listing (006 overview)
- Architect: undated inspection and invoice readings stay off the mileage timeline, so a missing date can never give red (006a AC-24)
- Architect: `python-multipart` (listing-service) and Pillow (agent-service) approved
- Architect: document calls use Bedrock `InvokeModel` with the Messages format and structured outputs. Claude Sonnet 5.5 rejects a forced `tool_choice`, any non-default `temperature` and disabled thinking, and the Converse document block passes only a PDF's extracted text (006b BR-1, BR-2)

### Open risks, all waiting for a real Bedrock run with real documents
- Every request shape in 006b comes from documentation, not from a call that succeeded. The smoke script `python -m agent.read_folder <folder>` is the first real test; it needs Tomer's yes (it costs model calls), his documents, and the instance role widened to the Sonnet model
- How well `pypdf` extracts right-to-left Hebrew from a real PDF is unknown. If the text comes out reversed, chunks and full-text search hold reversed text; the fallback is to send every PDF as a file
- `DOCUMENT_MODEL_ID` in `services/agent/.env.example` is a placeholder. The documented Bedrock id is `anthropic.claude-sonnet-5-5`; whether this account needs a regional prefix such as `us.` is not checked
- The seat count on the listing card reads a spec-sheet column (`mispar_moshavim`) that was not verified against the full dataset; it is left out when absent

### Carried forward for later specs
- Restarting listing-service does not end a statement its load was running in Postgres: on 7 Dec the old statistics query kept running as an orphan and blocked the next rebuild on a lock until it was cancelled by hand (`pg_cancel_backend`). If a deploy lands during a load, check `pg_stat_activity` before starting another. A statement timeout on the rebuild would close this; decide when 014 is next touched
- Registry load test: a run writes `ok` a moment before it unlocks, so a test that starts a new load the instant the previous one reads `ok` could get `409 load_in_progress` (correct behaviour). Not seen in CI; act only if it fails (PR #59 note)
- 011 real run: the RAGFlow containers may hold ports 80 and 443; the bootstrap refuses to start until they are free. Staff's yes must include stopping RAGFlow
- 015 AC-12 and 009 real emails can only be checked after the deploy
- Spec 011: the listing card reads `web/messages` from the repo root, so the instance needs the repo checkout; it also creates the nightly `badges.reevaluate` schedule, widens the instance role to the Sonnet and judge models, and settles the region (`.env.example` says `us-east-1`, the worker's says `il-central-1`; the account is `us-east-1`)
- Spec 008 answer model: `ANSWER_MODEL_ID` falls back to `DOCUMENT_MODEL_ID`; the forced final call sends `tool_choice: none`, from documentation, not a real call
- Citation `source_id` format (`fact:<uuid>` and the rest) is fixed by spec 008 QB-6 but typed only as a string in the contract; the web app strips the prefix. State it in the contract when 008 is next touched
- L-14's odometer warning on the sell form is not built (not in 010b's section); add it to 010c or the 006 follow-up
- Loading states use a line, not the design README's skeleton blocks (010a, 010b)
- `docs/design/` is still the US-era copy (three claim levels, no badge colours, no Hebrew face): refresh it from the design system
- Uploads hold the listing row lock during the S3 write, so a bid on a live listing waits for a concurrent upload on that listing. Accepted for the demo; revisit only if NF-14 is missed
- agent-service embeds inside the document's database transaction, so one connection is held while Bedrock answers. Accepted at demo scale
- Full-text search is exact-word: a Hebrew word with a prefix letter does not match its bare form. The vector ranking covers it; trigram matching (R-10) is decided in spec 013

- 013b needs: price constants in `eval/src/eval/estimate.py` checked against Bedrock pricing before the first paid run; `JUDGE_MODEL_ID` becomes an SSM parameter only once set; an extraction run re-embeds the documents it reads. 011's settings scan (`deploy/tests`) does not cover `eval/`
- 015c: pressing Enter in the find box before the page hydrates does a GET with `?text=` (Builder note); harmless, fix when 015 is next touched

### Housekeeping
- The AWS connector was disconnected all of 3 Dec ("connection was invalidated"). Tomer must reconnect it in the connector settings before any AWS read; nothing was read from AWS this session
- Local test notes: use `127.0.0.1`, not `localhost`, in `TEST_DATABASE_URL`. Two tests fail now and then on Windows only and pass in CI: `test_bid_concurrency::test_ac8` (tied timestamps) and `test_lifecycle::test_w7_messages_received_during_shutdown_are_released`. The agent tests use the database `<name>_agent`, created once with the `vector` extension (`services/agent/README.md`)
- Three folders under `.claude/worktrees` could not be deleted on Windows ("permission denied"). Git no longer tracks two of them; all can be deleted by hand

## Local setup (Tomer's Windows PC, 2 Dec)
- No Docker on this machine. Tests use Postgres 18 inside WSL Ubuntu (CI uses 16), reached at `127.0.0.1:5432`. WSL stops when idle, so hold it awake during a run (`wsl.exe -d Ubuntu -- sleep 600 &`). The 96 tests of spec 001 pass in about 2.5 minutes
- pgvector 0.8.1 is installed in WSL for Postgres 18 (2 Dec) and Postgres lists `vector` as available. The `turbobid` role is not a superuser, so whether it can run `CREATE EXTENSION vector` itself is not yet verified: spec 004 must settle who creates the extension, locally and on the instance
- The Architect reaches AWS through the AWS connector, as Tomer's course user. Account id, instance ids and addresses are not written in this public repo; the Architect reads them from the account each session

## AWS account, read on 2 Dec (nothing changed)
The course account, us-east-1, shared by the whole class. Tomer has two stopped instances there:

| | AgroPilot instance | RAGFlow instance |
|---|---|---|
| Size, disk | t3.medium, 20 GB | t3.xlarge, 50 GB |
| Elastic IP | yes | none |
| Instance role | its own | its own, Bedrock only |
| Open to the internet | port 3000 | nothing (22 and 80 from one address) |

- **Decision (Tomer, 2 Dec):** TurboBid deploys on the RAGFlow instance, and only after staff confirm it may be overwritten (the course still gives tasks on it). Until then, build locally. **AgroPilot is not touched:** its instance, Elastic IP, bucket and role stay as they are
- The RAGFlow instance role allows only `amazon.nova-pro-v1:0` and `amazon.titan-embed-text-v2:0`. Spec 011 must widen it to the product model and the judge model
- The RAGFlow instance has no Elastic IP: spec 011 allocates a new one (the account allows it)
- Bedrock in this account lists Claude Sonnet (4.5, 4.6, 5, 5.5) but no GPT-4: only `openai.gpt-5.4` and newer, and `openai.gpt-oss-*`. See "Needs Tomer"

## Done
- `CLAUDE.md` working agreement
- `docs/requirements.md`: every FR and NFR, all open questions decided
- ADR 001: transactional outbox
- Design system, copied to `docs/design/`
- All build specs, 001 to 013: `docs/specs/README.md` has the plan and the order

## Approved
- **Course staff approved the spec on 2 Dec 2026.** Building may start. `docs/spec.md` v3 is merged (PR #5)

## Decisions from staff, 2 Dec
- **No RDS.** Postgres 16 with pgvector runs on the EC2 instance, localhost only, with a nightly dump to S3 (spec 011, H-5 and H-6)
- **Models:** Claude Sonnet or lower, GPT-4 or lower. We use Sonnet for the product and GPT as the evaluation judge
- **MCP:** no separate mcp-server. listing-service mounts the endpoint itself and exposes two read-only operations by allow-list (ADR 002)
- **Accounts:** sellers (and bidders) must create an account, kept as lean as possible for a proof of concept: email, display name, password. No email verification, no password reset, no profile page. This is what U-1 to U-7 and spec 001 already say

## To do, in order (2 Dec, superseded)

Every step of the 2 Dec list is done except 013b and the price range. The current list is "To do, as of 9 Dec" at the top of this file.

## On hold
- **Price range** (pricing-service, spec 007): Tomer, 2 Dec. Yad2 has no official API; waits for a source of asking prices. Nothing else depends on it

## Blocked
- Nothing. 013b ran on 11 Dec; its report waits for the hand verdicts.

## Needs Tomer
See "Waiting on Tomer" at the top of this file. The 2 Dec list is closed: the instance, the judge model, HTTPS, Langfuse and the GitHub secrets are all settled.
