# TurboBid 059 · Build and review log

Scope is [059A–D](specs/059-home-and-selling.md), starting at `11972d2`. Each assignment has a separate Claude Opus 5.5 medium chat and isolated checkout. Local mocked verification only.

| Assignment | Builder | Independent review |
|---|---|---|
| [A · Logo reset](specs/059/a-home-reset.md) | [#295](https://github.com/Tomer232/TurboBid/pull/295) merged as `3f64325` | Reviewed `6159352`. All 8 required checks passed, 15 green overall, zero unresolved threads |
| [B · Ranked carousel](specs/059/b-ranked-carousel.md) | [#298](https://github.com/Tomer232/TurboBid/pull/298) integrated A/C at `df97bed`, B3 corrected at `007002f`, held Ask fixed at `77bf44f` | Focus recovery passed at `a27f363`. Touch correction `3f367f4` passed 62 independent unit and 15 Chromium cases plus 15/15 CI checks. Combined X2 passed locally at `36b1826`. Earlier checks on `77bf44f` passed 165/165 home and badge tests, 2/2 Chromium checks and 15/15 CI jobs including 8 required. |
| [C · Car chat and toggle](specs/059/c-car-chat.md) | [#296](https://github.com/Tomer232/TurboBid/pull/296) merged as `a8b267d` | Reviewed `ffa2bc5`, 62/62 focused tests passed independently. All 8 required checks passed, 15 green overall. Logo cancels pending Ask and clears one-use return. Retest car seven with B |
| [D · Buyer answers](specs/059/d-buyer-answers.md) | [#297](https://github.com/Tomer232/TurboBid/pull/297) integrated main at `f6e345e` | Conflict resolved. Independent 176/176 unit and 6/6 Chromium checks. Seller privacy finding resolved. All 8 required checks passed, 15 green overall. Joint X2 passed locally at `36b1826`. |

### 13 December · Integration dispatch, 17:49 Israel time

Five Opus 5.5 medium assignments launched on separate branches. 059B owns only the listing test, 059D only the web reply path. 061A owns the visual baseline, Demo L the control inventory and Demo M the verification matrix. Evidence and independent reviews are pending. The existing 060 owner retains #299. The Architect pushed the #288 index resolution at `2fb32b1`. No merge or deployment. Main `a8b267d`, course `9c2c6ec`.

Tomer authorized parallel work on A–D. Review each head separately, then check the integrated behavior of logo reset, Back scroll, the seventh vehicle's Ask control, chat toggling and buyer answers. Retest any affected behavior after resolving overlapping edits.

## Reports

### 14 December · Integrated gallery service and early uploads

Combined `6f8df174` and `8e5a68c4` locally as `04cb6f6f` (tree `dcb2bbc4`). The merge was clean. The web tree matches batch 5 and the OpenAPI contract is unchanged. No planning commits entered the product.

- **Independent verification** · From an archive of the combined commit, 157 listing tests passed on isolated PostgreSQL 16 with pgvector, covering lifecycle, invalid replies, gallery admission and HTTP fixtures. The 112 affected worker tests, listing OpenAPI check and 81 fragments passed. One Pydantic deprecation warning. External services were mocked.
- **Lifecycle** · The active attempt owns the write. A later rejection survives an expired request's success. The auction deadline is checked after locking and after inference. A changed effective licence queues a review. A queued job five minutes overdue or a review past its 60-second lease becomes retryable. Public membership is revalidated and private review reads are never cached. A material edit followed by a reversal during inference can require another call. No live provider timing or image quality was measured.
- **Browser comparison** · Ran the `5abebd97` gallery helpers against all nine service fixtures. All six review objects agreed on readiness. Only the reordered set passed. The refused ID matched the submission error, only accepted IDs appeared in the public sample, and stale order was distinguished from a submit refusal. This exercise excludes navigation and network races.
- **Open failure** · Observing the existing outage case showed that the first worker response was pending while the next owner read was unavailable. Repeated delivery reported unavailable. The seller could retry and approval then succeeded. The test passed because it checks the first HTTP status and subsequent owner state. The worker uses the stale code as a check-failure reason. [Correction brief](specs/056/J2-gallery-gate.md#failure-reported-to-the-worker-on-04cb6f6f) at `63f1b931`.
- **Batch 7** · Started listing and worker work from the integrated service using [059G](specs/059/g-draft-files.md) at `d495a432`. The same Builder received the worker response correction as a separate commit to keep one listing writer. Apply it independently to J2. Check for the same commit when integrating intake. Browser recovery and final combined journeys remain prerequisites for acceptance. Both switches stay off.

### 14 December · Gallery refresh and parallel work

Batch 5 remains the last accepted local integration. Two J2 corrections are under review. No feature flag was enabled.

Independent verification on `6f8df174` passed 138 reply, fixture and gallery gate cases on isolated PostgreSQL 16 with pgvector. One Pydantic warning. The listing contract check and all 80 changelog fragments passed. The private database was stopped.

- **Browser** · Independently passed 165 seller and chat unit checks, 16 gallery Chromium cases and six repeats of the removal case at `5abebd97`. Forcing the person photo to finish before the side photo put the refused item second. Removing that ID worked. The original intermittent failure had no trace, so its cause remains unconfirmed.
- **Blocked submission** · After a successful removal, hold the owner read and upload a PDF. The server accepted the PDF and marked the photos ready. The browser cancelled the only read and still showed loading with Submit disabled after 6.8 seconds. [Correction and mock checks](specs/056/J2-gallery-gate.md#browser-and-service-agreement-after-5abebd97) cover this sequence, both upload orders, order revisions, refusal codes, closure and private bytes.
- **Service** · The Builder reproduced 56 contradictory approvals on the previous code. Revision `6f8df174` refuses accepted photos with field conflicts or non-advisory reasons. Independently serialized 456 J1 decisions into the new validator with zero unexpected refusals. These use scripted observations. Real-image quality is unknown.
- **Integration preview** · The gallery browser and reply validator combine cleanly in a merge preview. Review lifecycle work is still outstanding. Separately, `eeb265e4` contains shared UI, live bids, announcements and watches based on `5b8107f4`. It merges cleanly with the service alone. A preview with the browser found five conflicts. Check the latest revision and coordinate with the existing owner before combining.
- **Browser reconciliation** · Keep both sets of mock controls in `mock-api.mjs`. In `useSellerListing`, preserve per-account access loss, the required read after writes and live figure updates. Check a bid and a closure during a held gallery read. Pass both sets of props through `SellerListingView` and `SellerListing`. Preserve suppression of the seller's own publication and hold announcements while `SubmitListing` is waiting. Repeat the sale, chat, gallery, bid and announcement journeys in both languages.

### 14 December · Gallery reply validation

The reply correction at `be4662518ed70addfcf80ed1caff2219b039c44a` changes listing validation, one test file and a fragment. The Builder reported 28 failures and eight passes before the correction. The independent run passed 78 gallery and fixture tests on isolated PostgreSQL 16 with pgvector. Listing OpenAPI matched and all 80 fragments passed. One Pydantic deprecation warning. Main and course remain at `6eb15dd` and `9c2c6ec`.

- **Direct comparison** · Ran the same two-photo draft through the service on `07c346db` and `be466251`. A detail supported by a nonexistent reference, a readable plate without digits and a partial plate with digits each allowed submit at 202 before the change. All three now mark both items unavailable and return 409 `photo_review_unavailable`. A valid linked detail and reference still submitted at 202 on both revisions.
- **Compatibility** · Passed 456 combinations of scripted observations through the J1 parser and decision code, serialized the replies and checked them against the J2 validator. All 456 were consistent. The second photo was unclear in 260, rejected in 144, an accepted detail in 36, a reference in eight and an accepted secondary exterior in eight. This checks compatibility of code paths with mocked observations. Live image accuracy remains unmeasured.
- **Remaining gap** · Separately changing an accepted record to report a make conflict or a non-vehicle reason left both items accepted and allowed 202 on both revisions. One Opus 5.5 medium follow-up from `be466251` addresses [these contradictions](specs/056/J2-gallery-gate.md#contradictory-accepted-decisions-on-be466251) under brief `8341b328`. Check the corrected validator with the lifecycle and browser changes before accepting batch 6.

### 14 December · Gallery service review

The initial service revision `07c346db57ecced12c2398a724aae2d58c109cd2` and browser revision `2cbd7694` combined cleanly as preview tree `2f13f154157b6296c1d1dde6128423841b7d5ffc`. The Builder reported 254 listing passes and 213 worker passes with one skip. Independent local runs on the preview passed 43 listing and migration tests plus 11 worker tests. Listing OpenAPI matched and all 80 fragments passed. Local PostgreSQL 16 with pgvector, fake reviewer and mocked storage only. Both test servers stopped. Main `6eb15dd` and course `9c2c6ec` unchanged.

- **Attempt ownership** · A replacement attempt at 61 seconds rejected the photo. The superseded success then changed it to accepted and submit returned 202. In a separate live case the auction expired during review, before the close worker ran. The new ID became public.
- **Evidence and recovery** · Removing a verified licence changed the evidence revision and invalidated the prior result. The prior reply returned 409 and the public set stayed intact, but zero replacement jobs were scheduled. Removing it mid-review also left every item unavailable. Delivering while disabled and re-enabling eight minutes later left queued items with zero jobs added on retry.
- **Reply checks** · A detail supported by an invented reference outside the sent IDs passed. A readable plate without digits and a partial plate with mismatched digits each passed too. Each direct submission returned 202. These were scripted inconsistent responses. They establish a validation gap and say nothing about its frequency with a real provider.
- **Cache and interface** · The public photo advertised 86,400 seconds of freshness. Owner detail and order returned no cache directive. The web and service fields for the review, each item and order input agree. Both route verbs and direct reply shapes agree. The mock increments order version only on reorder, while service also increments it on membership changes. Mock submit prioritizes missing references ahead of rejected items, opposite the service. The mock also collapses unavailable and missing-reference cover refusals into replacement. Align those cases with the corrected service when the browser work returns and replay the fixtures on the combined revision.
- **Action** · Two isolated Opus 5.5 medium assignments from the service revision follow [the correction brief](specs/056/J2-gallery-gate.md#service-corrections-after-independent-review-of-07c346db) at `f6619b4c`. One owns lifecycle, deadline and caching. The other owns J1 reply checks. Browser corrections continue separately. Keep batch 5 as the accepted base and reviews disabled. No push, PR, live image or deployment work.

### 14 December · Gallery browser review

The J2 web Builder delivered `ca1d0afa` and `2cbd7694daf18a197be4acd875db49182d73b03b` on batch 5. The Builder reported 998 unit, 10 gallery and 233 related browser passes. The Hebrew header still overflows at 320 px. Carry that issue into 061D. Replacement appends the new photo and the seller can reorder it.

- **Independent verification** · A clean archive of the browser revision passed 147 seller and chat unit checks, the production build and all 10 gallery Chromium cases with no retries against the local mock. Both catalogues matched all 16 J1 reason codes. Main `6eb15dd` and course `9c2c6ec` were unchanged.
- **Additional Chromium checks** · With two approved photos, removing the cover left Submit enabled until the held owner read returned. Losing the response after a successful 201 upload left Submit enabled with a success summary while the server reported ready false. Dropping the review field from the next owner response after upload restored the old uploader and enabled Submit. A simulated 409 outage followed by successful retry on the same revision left Submit disabled alongside a success summary and the obsolete error.
- **Account change** · While an upload response was held, a second tab signed in as the other fixture account. Its login returned 200. The first tab then received 404 on its own refresh but kept the draft heading and both private rows visible. This reproduced on the existing seller page. The test observed retained browser content, with no successful unauthorized service read.
- **Action** · A separate Opus 5.5 medium correction assignment uses [the browser brief](specs/056/J2-gallery-gate.md#browser-correction-after-independent-review-of-2cbd7694) at `be757c07`. Keep batch 5 as the accepted base. Repeat the failure cases and verify the service contract against the mock before moving on. All verification was offline with fixture data.

### 14 December · Batch 5 accepted locally and batch 6 started

Local `integrate/demo-batch-5` at `5b8107f4c8a26311838a38a7e40b4f1298eaca6a` combines the title editor at `442ec8d` with corrected [private intake](specs/059/f-private-drafts.md) at `b4be07002c63af0579f21ba7591f1f71b722b430`. Tree `f1785337e3c8a1949efa14aa87d93620e737472d` matches the exact archive tested. Web matches the editor parent and services match the intake parent. Only web and the title fragment differ from the intake parent. Planning history stays separate.

- **Builder evidence** · 18 of 27 added cases failed on the earlier code, including a historic upgrade case that needed fixture corrections. The corrected draft suites passed 89 tests. The wider affected run passed 297, including the populated upgrade, historic reads, submission and deletion.
- **Independent checks** · A fresh local archive with isolated PostgreSQL 16, pgvector and mocked providers passed 148 focused tests in 218 seconds. These covered titles, draft starts and edits, cleanup and migrations 0037 and 0038. The run excluded 25 unrelated cases and emitted one Pydantic deprecation warning. Listing OpenAPI matched and all 78 changelog fragments passed.
- **Replay and privacy** · A start and resume now left two receipts. Deletion returned 204 with private, no-store caching. Both an original create retry and a resume retry returned 404 after deletion. Starting a replacement then retrying the old operation left exactly one intake. Both resume paths returned 409 for another plate while the original existed. Once deleted, the destination takes precedence and the retry returns 404 even with a changed plate. This avoids retaining a searchable plate digest. Updating English preserved Hebrew. An idle sweep after 25 hours removed all 11 receipts in the independent probe.
- **Batch 6** · Two Opus 5.5 medium Builders started on the same accepted revision in isolated checkouts using [J2](specs/056/J2-gallery-gate.md) at `769f0ca`. One owns listing, worker, migration, contract and fixtures. The other owns both seller views, catalogues, browser tests and mock. Check their responses against each other and repeat the combined journeys before 059G and 061D. Intake writes stay disabled by default. Real-image approval and timing remain open. No push, PR, deployment or live provider calls.

### 14 December · Batch 5 review and corrections

The 059F Builder reported 1,756 local passes across listing and common at `cc880b246b9c4efd70dd2003b6761e53c46b9471`. The initial implementation had no failing baseline run. A clean merge preview with `442ec8d` produced tree `c2b172c915e32d032a59980756b51d434b4563b7`. Web matched batch 4 exactly. Services matched F exactly. Only the E fragment and web differed from F. The combined tree is a test candidate. Batch 4 remains the accepted base.

- **Independent local run** · Archived the combined tree. Listing OpenAPI matched and all 78 fragments passed. Isolated Postgres with mocked providers passed 113 title, draft, start, race and 0037/0038 migration cases. Another 25 migration cases were deselected. One warning. Main `6eb15dd` and course `9c2c6ec` unchanged.
- **F2 and F4** · In a second isolated database, a create and a successful resume left one receipt. After deletion the resume retry returned 201 with a different ID. Reusing the operation for a different plate after either 200 path also returned 201. The 201 replay control after deletion returned 404. A cleanup pass after advancing the clock 25 hours left all ten expired records. The cleaner only covers quota, sign-in challenges and return intents.
- **F1, F3 and F5** · Updating just English after storing both descriptions overwrote Hebrew. The legacy input fills omitted languages before the draft handler assigns both columns. OpenAPI lacked the 200 response body for resume. DELETE 204 had no cache directive. Verify historic reads and submission of a complete draft across the populated upgrade. Both test servers stopped.
- **Action** · One Opus 5.5 medium correction assignment from `cc880b2` using [the F brief](specs/059/f-private-drafts.md) at `6c973b1`. Keep the derived next step and one UUID. Disable new writes for rollback while retaining compatible reads and the competing-create check. Until the chat supports resume, the old form alone cannot continue an existing intake. Repeat these probes on the corrected combined revision before J2. No push, deployment or live calls.

### 14 December · Batch 4 accepted locally

Local `integrate/demo-batch-4` points to `442ec8d3009b7cf63bf2ed59303cef30d1128413`. Web tree `9585e444249082b266dbff436b3ec69f0cb8ee0e`. Only web and the E fragment differ from `56ec905`, so the 44 independent title and migration checks still apply. Main `6eb15dd` and course `9c2c6ec` are unchanged.

- **E3** · Save compares each field with the text it started from. Refresh adopts the latest stored values for untouched languages. Restore resets the baseline and keeps real edits. Two intentional writes to the same language retain the existing API behavior.
- **Independent verification** · A clean archive of the final commit passed 123 focused unit tests, the standard production build and 14 Chromium cases selected by 059E in selling, sell chat and car page without retries. All 77 changelog fragments passed. The Builder reported 973 unit tests and 87 browser cases, with a declaration moved after the browser run. The independent rebuild included that move.
- **Two tabs** · Opened the same draft at 390 and 1366 px in opposite languages with reduced motion and emulated touch. Reverted an edit in tab one, added whitespace, saved a new value in tab two and restored the other language in tab one. Reopening showed the newer value and unchanged Save sent nothing. Next, both tabs deliberately edited different languages. Both changes survived a reload. Reversing the locales gave the same result. All eight PATCH bodies across the two runs contained only the intended field. Local mock only. Servers stopped.
- **Next** · Review F against its own base and combine the approved changes with this revision before J2. The 320 px Hebrew page overflow stays with 061D. No CI, deployment, real device or live model result on this revision.

### 14 December · Title recovery verified, concurrent edit correction open

Reviewed `4cb1a5886c96c45d411413412d1dc0b27582674d` on `56ec905`. The only changes were web and the E fragment. The Builder reported 962 unit and 106 Chromium passes. On a clean archive I ran 112 focused unit tests, the standard production build and all ten selected 059E browser cases with no retries. All passed using the local mock.

- Both locales kept unsaved edits through restore and locked fields while saving. A separate reverse-direction check preserved the invalid English edit after Hebrew restore. Cancel kept the restore. At 320, 390, 1199, 1200 and 1366 px the editor fit with reduced motion, keyboard entry and emulated touch. The Hebrew page still overflowed by 7 px at 320, tracked in 061D U3.4.
- The reported account concern did not reproduce. The root conversation provider remounts its children on account departure. In HE and EN, signing out with a held title save cleared the private chat, editor and composer. Releasing the reply and reloading as a different account exposed none of the previous draft markers. This checked a same-tab sign-out and subsequent login, not cross-tab session synchronization.
- **Open** · A separate authorized request changed Hebrew while the dashboard editor was open. Restoring English from the original editor left the old, untouched Hebrew title pending. Save then sent that stale value in both locales. Dispatched the [E3 follow-up](specs/059/e-automatic-title.md) from `4cb1a58` using the brief at `9a97271`. F retains the listing files. Review the final E and F heads together before J2.

### 14 December · Automatic title review and private intake dispatch

Reviewed `56ec9053751731aad57526678fb9632444c2d01e` on `8b9a9f1`. The Builder reported 299 backend tests, 940 web unit tests and 102 Chromium cases passing. The listing interface is ready for [059F](specs/059/f-private-drafts.md). The [059E editor](specs/059/e-automatic-title.md) needs correction.

- **Independent local results** · 44 title and 0037 migration tests passed on isolated Postgres, including upgrade from existing data, rollback preserving edits and event snapshots. Listing OpenAPI and all 77 fragments passed. On the archived web tree, 80 focused unit checks, the standard production build and six Chromium cases selected by 059E passed against the local mock. The servers were stopped.
- **E3 failures** · In the seller dashboard fixture, restoring English sent just the English null override but discarded an unsaved Hebrew edit. Reopening after typing into Hebrew during a delayed English save also lost the new text. A helper check showed that even a no-op save could convert a repeated-space legacy title into a manual one. The client counted a non-BMP character twice at both length boundaries. Repeat these checks and guard against stale chat callbacks.
- **Layout** · Opened the editor by keyboard with reduced motion in HE and EN. At 320, 390, 1199, 1200 and 1366 px all editor inputs and buttons fit, including with a 120-character value. The signed-in HE page overflowed by 7 px at 320. [061D U3.4](specs/061/D-shared.md) retains F11. Touch, physical devices and live services remain unverified.
- **Next** · Two isolated Opus 5.5 medium Builders started from `56ec905` using the briefs at `27b338a`. E owns web and its existing fragment. F owns private storage, migration 0038, contract and service fixtures. Keep the planning history separate. Check both heads independently, combine once and verify the web tree matches the approved E correction and listing matches F. J2 waits for this review.

### 14 December · Batch 3 accepted locally and 059E started

Combined `a0878fb` with `c994fed` as `8b9a9f102cfcd7fbf5dec852ec12436d700b9b9e` on local `integrate/demo-batch-3`. Web tree `2772280ad75c30c9f5f862bc92cf3017ac7f09bd` is unchanged. Every file outside web matches the server revision. No planning history or deployment. Main `6eb15dd` and course `9c2c6ec` remain unchanged.

- **B1–2** · Listing `users.py:48,84` and `google_sign_in.py:251` handle a conflict specifically on email inside the insert. The losing request exits before a subscription event, Google identity, return claim or session can be created. The test file matches the preserved patch. The four ordered pairs of Google and email registration in `test_google_sign_in.py:249–283` and the simultaneous same-subject case at line 82 passed independently. The Postgres log contained zero unique-email errors and zero test email addresses. A deliberate division by zero after the race window was logged once.
- **B1–3 and A3** · The broader run passed 125 tests, including the five above, users, protected returns, HTTP conventions and the guest plate comparison during a concurrent publication. The fixture volume was F with the original 5 GiB threshold. Both runs reported one warning. Ruff check and format passed on the three changed Python files. Listing OpenAPI matched and all 76 fragments passed. Local Postgres was stopped. B4, live performance and CI on this local revision remain unverified.
- **059E** · Dispatched one Opus 5.5 medium Builder from `8b9a9f1` for AT-1–6 and E1–4, including the legacy heading and publication checks. The system volume had under 400 MB free at dispatch. Use dedicated F scratch space for large generated files. No concurrent listing or web edits.

### 14 December · Registration work resumed at 03:51 Israel time

Verified the saved test patch checksum and dispatched one Opus 5.5 medium Builder from `358a30c`. Main `6eb15dd` and course `9c2c6ec` are unchanged. The server base is an ancestor of `c994fed`. Only web differs between them. After the server review, the combined web tree must still be `2772280ad75c30c9f5f862bc92cf3017ac7f09bd`. Repeat the four registration races and same-subject control against an isolated Postgres log before accepting Batch 3 and starting 059E.

### 14 December · Registration collision recovery

The Opus 5.5 medium Builder reached the usage limit after writing tests on `358a30c`. No application edits were present. The original checkout is intact. Preserved only the change to `services/listing/tests/test_google_sign_in.py` as `C:/Users/Solo 25/.t3/scratch/turbobid-056b-race-recovery-358a30c/registration-tests.patch`. SHA-256 `14a0ec369c6788271486dc5c0730618fa94b8be9655b8e4426a956bf867126a8`. Verified that the patch applies cleanly to the base and reverses cleanly against the modified test file.

Independent test run on isolated Postgres 16 with fake Google. All four pairings of email and Google winner and loser failed at the database error assertion. The local database log contained four unique-email violations, four fixture address disclosures and four user INSERT statements. The same-subject simultaneous callback control passed. The scratch cluster was stopped. The test file needs a Builder commit together with the [server correction](specs/056/B-google.md).

One-time resumption scheduled here for 03:51 Israel time on 14 December after the 03:50 reset. Keep Opus 5.5 medium and start from `358a30c`. Combine the verified server correction with `c994fed` and advance to 059E after acceptance. Main `6eb15dd` and course `9c2c6ec` unchanged.

### 14 December · Batch 3 browser accepted locally

Combined the discarded return fix `47d5915` and shared notice `e0f17a4` with `96b935a`. The resulting local candidate is `c994fed`, tree `e8b8b0e1e2190aabcb5928cefd7d8a398b4b0665`. All ten changed files are under web. Services, libraries and contracts are unchanged.

One localized explanation precedes both sign-up options. The email field references it with `aria-describedby` and retains its validation message. The browser checks cover Google enabled, disabled and blocked, Tab order, one notice, linking, unsent drafts, account changes, recovery, registration and sign-out. The separate provider outage and error cases ran in unit tests.

The Builder used webpack after a missing stylesheet error. On a fresh local archive under a path with a space, Node 22.23.2 and the locked dependencies, the standard `npm run build` generated the stylesheet and Next 16.5.0 Turbopack built successfully. The stylesheet SHA-256 matched the Builder's copy. The original failure remains unexplained. Catalogue and style checks passed. Independent results were 135 tests across ten unit files and 62 Chromium cases against the mock with retries disabled. Real Google, device and CI checks remain separate. Server log verification still gates Batch 3.

### 14 December · Discarded return correction

Accepted `47d5915` locally on `fb57960`. Only the return helper and its unit tests changed. Independently reran all three failures below with the same TypeScript helper and stub API. Each produced zero redemption requests and no readable pointer after recovery. The six affected unit files passed 101 tests. A new verified save clears the page-level block. If storage refuses both removal and overwrite, reloading loses that in-memory block. Server-side account binding, one-use redemption and ten-minute expiry still apply. Recheck the combined browser build after the sign-up adjustment.

### 14 December · Batch 3 combined sign-in checks

Combined `114f598` and server `f838dae` into local `358a30c`, then browser `fb57960` into test revision `96b935a`. Its web tree matches the browser revision. Services, libraries and contracts match the server merge. No planning commits came in. The accepted base remains `114f598`.

**B1–3 server** · Reviewed single-browser upsert, first-account binding on email and Google registration and sign-in, invalidation on account change, single redemption, session availability header and the startup and periodic cleanup of expired challenges, intents and quotas. On the combined revision, 196 local Postgres 16 checks passed in 322.71 seconds with one warning. These included migration and rollback, the previous shutdown stalls, guest and handoff cleanup, Google, email, account binding, HTTP conventions and the listing contract. No 300-second shutdown recurred. Listing OpenAPI and all 76 changelog fragments passed. The guest plate concurrency check failed on the system volume with less than 5 GiB free. The loader checks its download volume before fetching the fixtures. The same test passed on F with the threshold unchanged. For this machine, point pytest at a fresh dedicated temporary directory on F. Never reuse an existing directory for `--basetemp` because pytest clears it.

**B1–3 browser** · The first correction at `fb57960` passed 88 focused unit tests and 54 Chromium cases with the local mock and retries off. The helper reported a failed save when access was denied or the write silently disappeared. An ordinary save followed by cancellation made zero redemption requests. Google now requires an explicit enabled header. Inline question and selling drafts are cleared with their account.

**Decisions and remaining work** · Three isolated corrections, all on Opus 5.5 medium. The [B brief](specs/056/B-google.md) includes the reproduction and acceptance criteria for each.

- Registration races returned the expected 409 responses, but Postgres wrote the test address in two unique-key error details. The server owner starts from `358a30c` and handles expected conflicts at insert time. Recheck the isolated database log as well as service logs.
- The sign-up notice is below Google in the email field hint. The panel owner starts from `fb57960` and puts a single accessible notice before both registration choices.
- The return helper owner starts from `fb57960` and handles temporary read failures and silent removals. Three in-memory probes each produced one unexpected request to redeem a discarded pointer. They covered reads recovering after a failed save, a read failing while forgetting an earlier save and removal silently doing nothing. No user data or real provider was involved.

Combine and rerun the affected checks before 059E. B4 still requires registered Google access and real phones when live testing resumes.

### 14 December · Live hub shutdown and the first sign-in corrections

**F2** · Reviewed `114f598` on `849b218`. The hub now observes a stop requested during pruning before it clears its wake or starts another sync. With a 50 ms held prune, an independent probe completed shutdown in 62–63 ms at intervals of 0.2, 0.8, 1.5 and 300 seconds. Before the fix the first three took 260, 866 and 1,578 ms. The Builder saw 12 failures before the patch and four clean runs of 32 lifecycle cases afterwards. One guest cleanup timing assertion failed after load, then passed in isolation and in three reruns of its file. The independent Postgres run passed all 62 cases across lifecycle, load, guest cleanup immediately after load and replay. That includes the 100-bid burst and 20-second soak. All 75 changelog fragments passed. Advanced local `integrate/demo-batch-2` to `114f598`. The 30-minute result below belongs to `849b218`. Repeat on the integrated builds in M8.

**B browser** · Reviewed `31abefd` on `e3830b2`. Verified account and page changes, the return path after language removal, review of the original amount against the current minimum and recovery from delayed sign-in. Independent runs passed 135 focused unit tests and 57 local Chromium cases for Google returns, language changes and the seventh-car journey. The 4.99-second Ask case passed six further attempts with retries disabled. The mock proxy logged a connection reset during those repeats. Keep the timing case in the integrated run.

**Open B work** · With a successful mock API response, denying the tab storage getter produced a successful save with no readable pointer. Reads and removals could also throw. A browser follow-up owns failed-save recovery, explicit Google availability, the pre-registration notice and clearing inline drafts on account changes. The server owner handles account binding, concurrent registration, expiration and the availability header. Verify both together before moving to 059E. Real Google and device checks remain deferred.

### 14 December · F3 accepted locally, F2 shutdown assigned

Advanced `integrate/demo-batch-2` to `849b218` from `1a34927`. The only change is `services/listing/tests/test_live_load.py`. Each connection must receive a real ready frame, close and join its reader, then transfer the cursor and bid IDs. Errors, resets, incomplete histories and leftover threads fail the run. The 3-second read timeout and 10-second drain remain unchanged. All seven database-free controls passed independently, with three database cases deselected and one Pydantic deprecation warning.

Verified the local 1,801.1-second run on tree `8ef1d832307e40b9320fc76a6b0fb2f4e2f44b78`. Each of 30 distinct readers reported 3,373 unique accepted bids, exact ordered equality and the same digest as the committed history. That gives 101,190 deliveries across 25,635 connections. No failures, open streams or outstanding pool connections remained. Across 358 samples, reader count stayed at 30, thread count peaked at 74, the pool peaked at nine and the buffer held at most 1,024 events. The separate burst delivered all 3,000 receipts with p95 96 ms and maximum 129 ms. Soak bid API p95 was 57 ms. Its slowest request took 2.003 s. The largest sampling gap was 6.8 s. Their cause remains unconfirmed.

Evidence lives under `~/.t3/scratch/turbobid-f3fix-20261214-0020`. All 15 static files matched the manifest. The original 5,089 bytes of the PostgreSQL log matched its digest. Seven shutdown lines were appended afterward. Final log SHA-256 is `0660d128a63376dee9330bb182a2f2171734e160a61675586c35f5f79a0a77ff`. The test timer supplies the soak duration. The wrapper waited for the host sampler after pytest. Discard process memory and handle samples because they tracked the launcher. The history comparison and reader counts stand independently. These are local loopback results with mocked providers. Browser paint, deployed F4 and integrated M8 remain open.

F2 shutdown is now assigned to Opus 5.5 medium on `849b218`. Previewing a merge with the B candidate `e3830b2` changes only the F3 test relative to B. Both B corrections continue from their original parent. Main `6eb15dd` and course `9c2c6ec` unchanged.

### 14 December · B candidate review and independent F2 finding

Reviewed the eight local commits from `1a34927` through `e3830b2`. Independent runs with a private PG16 cluster and fake Google keys passed 107 tests across Google, returns, users and migrations in 439 s, including a long pause. A separate overlapping selection with only migration 0036 passed 83 in 76 s. Each run reported one warning. Both clusters stopped. Listing OpenAPI and 75 changelog fragments passed. The local production web build passed 42 Chromium tests without retries across Google returns, locales and the seventh-car journey. These used a fake Google script and the web mock. B4, real origin registration and real device proof remain open.

**B needs corrections.** The server checked the browser and handle on redemption without checking which account signed in first. Registration flushed the new Google user outside the collision handler. Cleanup of expired private returns depended on another save. In the client, the redemption cache lived beyond unmount and sign-out. Local expiry could silently lose the return, a disabled provider still received a challenge request, and the bid panel could open using a cached minimum. Two independent Opus 5.5 medium assignments now own [the server and web fixes](specs/056/B-google.md) from the same product parent. Review their combined behavior before 059E. The current guest flow carries the displayed minimum. G2 owns guest-entered amounts, D owns the seller-contact action and 059H owns plate revalidation.

**F2 shutdown** · The longer backend run paused for about one prune interval and resumed. Independently reproduced a lost wake in `LiveHub` by stopping it during a 50 ms simulated prune. A 200 ms interval took 260 ms to stop, 800 ms took 866 ms and 1,500 ms took 1,578 ms. The original pause had no stack capture, so its precise cause is unconfirmed. The [F2 brief](specs/056/F-live-events.md) is queued for the next free Builder. It is separate from F3's reader-retention work. Main `6eb15dd` and course `9c2c6ec` unchanged.

### 14 December · F3 long run failed, test correction dispatched

Verified all 31 file hashes in the local archive `~/.t3/scratch/turbobid-f3-1a34927`. On `1a34927`, 30 loopback clients received all 100 accepted bids in order in the burst. Receipt p95 was 97 ms, slowest receipt 113 ms and bid API p95 31 ms. The negative delivery controls passed.

Neither soak reached 1,800 seconds. The first recorded 2,845 accepted bids, 21,555 reconnects and 19 complete histories. The second recorded 2,318 accepted bids, 17,565 reconnects and four complete histories. Both cleaned up all streams and checked-out connections. Aborted readers skipped final history capture. Exact delivery during the soak remains unverified.

The second attempt recorded 26 reader timeouts within 10 ms of each other during a process-wide stall. A separate diagnostic tied pauses to full garbage collections and counted 1,550 retained readers and 10,473 frames for 30 server streams. The test keeps all closed readers for a final thread check. The busy host may also contribute. There is no confirmed server fault.

Assigned [the F3 correction](specs/056/F-live-events.md) at `097dfb2` to Opus 5.5 medium on the same product base. Verify thread shutdown on each close, discard old readers, retain partial diagnostics and rerun with the original 3-second timeout. F3 stays open pending the full run. B retains auth and web ownership. F4 and M8 remain separate. Main `6eb15dd` and course `9c2c6ec` unchanged.

### 13 December · Batch 2 integration and batch 3 start

Reviewed `734d596` on `3707524`. Replay now advances through holes at the end of a drained page sequence. A fresh read of the retention boundary detects pruning during replay. Stream cursors that fail validation trigger reset. The recent list still rejects malformed page tokens. The 18-car, 36-watch fixture distinguishes a declared hybrid from a base fuel paired with a hybrid drive. Demo I must use both fuel fields and treat a missing fuel as ineligible for a fuel exclusion, per ADR 015. The corrected soak checks every accepted bid against every reader, including the first and last bid.

Combined `9f496f0` and `734d596` locally as `1a34927`, tree `f361d07d366cedead93ca06a30b3ef0fffb866f8`. The listing and deployment paths match F. The web, common, agent and evaluation paths match the other parent. On a clean export with PG16 and mocked providers, 77 checks passed, 342 were deselected and one warning was reported. This included live event, replay, match and load tests with the short soak, session and guest bootstrap checks, contracts and selected gallery privacy cases. Both OpenAPI checks passed, Alembic heads are listing `0035` and agent `0006`, and 74 fragments validated. The temporary database stopped.

All 24 proxy tests passed locally with Caddy 2.10.0 on F. On the identical web tree at `bde2d8b`, 20 Chromium tests passed across locales and the seventh-car Ask journey with the local mock. These checks do not establish deployed performance or live model quality.

Started B1–3 and the 1,800-second F3 rerun on `1a34927` in separate worktrees with Opus 5.5 medium. Long delivery, resource use and timing remain open. B4, F4 and real provider registration remain deferred. Added the 056F title handoff to 059E, which follows B. Main `6eb15dd` and course `9c2c6ec` remain unchanged.

### 13 December · J1 local acceptance with access log verification

Reviewed `c79da2b` on `f697402`. Only the J1 test file changed. The new checks validate the request ID, log timestamp and duration as metadata. They still inspect the error detail, messages, log extras and traces. The 24 controls inject synthetic leaks into each of those four channels.

Combined `d01c0a5` and `c79da2b` locally as `9f496f0`, tree `53b178c5e31f0496047168e46e237a2220bfed5f`. On an export of that tree with PG16 and mocked providers, 86 selected tests passed, 305 were deselected and one warning was reported. Agent OpenAPI and 73 changelog fragments passed. Repeated the 12 mixed-separator cases with the service's `make_handler` writing JSON in memory. All 12 emitted the chosen request ID and status 502. No other non-timing field contained the digit group. Both scratch databases stopped. The original F head merges cleanly in preview. Its replay and parity corrections are still required before B.

The agent decision and privacy checks meet local J1 acceptance. [J2](specs/056/J2-gallery-gate.md) owns the actual plate comparison, gallery revision and promotion. Keep blocking disabled until the approved image study measures real quality, false retakes, latency and cost. Unrecognized trim suffixes may still require review. Main `6eb15dd` and course `9c2c6ec` unchanged.

### 13 December · 061C accepted locally

Verified the web changes in `215544f` byte for byte against the preserved patch. The remaining change at `bde2d8b` gives Translate and Show original a 44 px minimum width inside the question card. The Hebrew label had extended the clickable area beyond the clipping edge. The fix keeps the text at the logical start and retains the real hit and neighbor assertions.

Independently passed 196 unit tests, 12 translation repeats across Hebrew and English at 390 and desktop, then 66 Chromium tests across primitives, locales and the seventh-car journey. The 66 include the four translation cases. Production build against the local mock on ports 3317 and 4317, no retries. Both ports closed. No real-device or design-sheet sign-off. Repeat the regression in [057](specs/057-stored-translations.md) and [061H](specs/061/H-responsive.md).

Combined `55b35db` and `bde2d8b` locally as `d01c0a5` on `integrate/demo-batch-2-controls`. Verified the web and design trees match the tested revision and every backend file remains identical to batch 1. Combining it with `b6d92f5` would be clean. F and J1 follow-ups remain separate. Main `6eb15dd` and course `9c2c6ec` unchanged.

### 13 December · Local proxy verification and resumption

The complete `deploy/tests/test_proxy_routes.py` suite passed on `3707524` with the verified local Caddy binary and stub upstreams. The 24 tests include the nine route and streaming checks below. No live F4 result. The usage limit interrupted the inline correction and prevented the first J1 test assignment from starting. After 22:50 Israel time, dispatched the saved inline changes, test-only privacy correction and F fixes on separate Opus 5.5 medium assignments. Their results remain pending.

### 13 December · Batch 2 local preflight and corrections

Built `test/demo-batch-2-preflight` locally on `55b35db`, adding F at `3707524` as `40a4579`, J1 at `f697402` as `b1d7740` and 061C at `aee9dad` as `b6d92f5`. Tree `de778142e80edd412a31ef300111b21f0bd37ebd`. Verified disjoint changes and identical component trees. Single migration heads listing `0035`, agent `0006`. All 74 fragments validated. A combined run passed 34 selected tests and failed one privacy assertion described below. Main `6eb15dd` and course `9c2c6ec` remain unchanged. No push or deployment.

- **F.** Independently passed 68 checks on `40a4579` including migrations, replay, the 100-bid burst, the short soak and contracts on temporary PG16. Ran nine routing and streaming tests successfully with Caddy 2.10.0 in scratch, verified against the release SHA-512. The builder's 30-minute run reported 3,387 bids and 25,713 reconnects. Its equality check permitted contiguous subsets, so complete delivery across the soak is unproven. F4 remains pending. With the real stream methods and a simulated missing position 2 after event 1, ready stayed at 1 and two empty catch-ups made no progress. The parity fixture also excludes one real SQL result. [Corrections](specs/056/F-live-events.md) include the [fuel ruling](adr/015-demo-contracts.md) and repeating the long soak before release.
- **J1.** Both orders of all 11 independent examples behaved as required, including the two secondary colours, Model 3/Y, Evoque/Velar, Ioniq 5/6 and trim controls. On the first-batch tree plus J1, 311 checks passed and one failed when the random error request ID contained the digits 345. The same assertion failed on the combined preflight, this time in the other observed field. The synthetic sequence appeared in 84 of 10,000 clean error bodies, exclusively in request IDs. [Test correction](specs/056/J1-photo-evidence.md) required before sign-off. Real model quality is unmeasured.
- **061C.** The interrupted changes were saved as `~/.t3/scratch/turbobid-061c-aee9dad/inline-uncommitted-58960fff.patch`, SHA-256 `cf15bcb19f0c7676a0b559b09523081cf16fd54054db8dc94566a7a8ed85486b`. Verified the patch applies to `aee9dad`. Passed 33 focused unit checks and 44 of 46 Chromium checks. The Hebrew Translate edge failed at 390 and desktop. Three repeats produced six Hebrew failures and six English passes. [Resume brief](specs/061/C-primitives.md) includes both failing cases.

### 13 December · First local integration and gallery consistency

Combined `95f9cea` and `0391a17` as `23da5f9`, then `9234046` as `55b35db` on `integrate/demo-batch-1`. Tree `739d135f7e7090dee44b63289df57d93ca35a2d1`. The paths were disjoint. Verified listing and common against A, agent and eval against E and web against 061B. The candidate includes main `6eb15dd` and the corrected carousel. No planning history or batch 2 edits. On an export of the combined commit, 113 selected tests passed with 32 deselected and one warning. Covered the two OpenAPI contracts, session and guest checks, access logs and agent failure behavior. All 71 changelog fragments validated. This is a local integration point. The integrated browser journeys, CI and both release runs remain pending. Course `9c2c6ec` unchanged.

Reviewed `d947b2d` independently on local PG16 with mocked services. All 218 gallery, colour and contract checks passed. OpenAPI matched. The four cases from `c05e063` were held in either order. Q3 trims and a less specific Range Rover reading stayed eligible. Three additional pairs passed incorrectly in both orders. Model 3 and Model Y, Evoque and Velar, and red and white secondary exteriors with a reference with no paint reading all passed. Assigned [J1 consistency](specs/056/J1-photo-evidence.md) under `98c2e37` and added [J2 publication checks](specs/056/J2-gallery-gate.md). Both scratch servers stopped. No live or real-image evaluation.

### 13 December · Shared controls and keyboard review

Reviewed `aee9dad` on `9234046`. Independently passed 32 unit tests for primitives, global styles and token generation. All 52 Chromium tests for primitives and theme passed in English and Hebrew against the production build with the local mock, retries disabled. Both test ports closed. Merge preview with `95f9cea` was clean. Main `6eb15dd` and course `9c2c6ec` unchanged.

Archived 60 before and 60 after captures with verified copies of the harness and metrics under `~/.t3/scratch/turbobid-061c-aee9dad`. The manifest SHA-256 starts with `2af04fbc1202`. Each side has 15 states per language at each of 390 and 1440. The before metrics repeat the four menu states. The harness overcounts some borders and can sample during animation. Use settled edge hits for target size. Inspected the phone menu, notifications, bid confirmation and failed sign-in. Matching the full design sheet and physical touch remain unverified.

The size test exempts every inline Button, including standalone icons. [U2.3 follow-up](specs/061/C-primitives.md) assigned under `3560ce4` for the notification close, bid count and related actions. Keep account menu spacing with 061D. The header overflow and page-level text links remain with their screen owners.

### 13 December · Photo references with incomplete registry records

Reviewed `c05e063` on `1bc8485`. All 149 focused gallery, colour, contract, HTTP and provider failure tests passed independently on temporary local PG16 with mocked services. The agent OpenAPI check passed and the server stopped. The earlier Q5 and third-colour examples now return unclear, and the mixed-separator identifier invalidates the response. A Q3 S Line linked to the plate-bearing Q3 still passes.

Four additional scripted cases reproduced a gap. With the corresponding registry field missing, a linked Q5, BMW or red crop passed beside a white Audi Q3. White and red exteriors both qualified independently. [J1](specs/056/J1-photo-evidence.md) is correcting those cases under `a271823`. Hold conflicting candidates for review when neither has authoritative support. J2 still compares plates. Real-image quality and live service timings remain unverified. Main `6eb15dd` and course `9c2c6ec` are unchanged.

### 13 December · Account cookie accepted locally, gallery follow-up assigned

Reviewed `95f9cea` on `be0dd4c`. Only the invalid-token guard, codec tests and fragment changed. Independently passed 127 common tests, 18 selected listing tests, lint, formatting and changelog validation. On the actual listing app with local Postgres and mocked providers, a malformed payload and a malformed signature both yielded 401 `not_authenticated` on the protected read. The session check returned 200 with a null user and private no-store caching, issued a guest cookie and then reused it without issuing another. [B](specs/056/B-google.md) owns permanent HTTP coverage when it edits the listing session routes. The codec regression is already tracked. Merge previews against the 061B and J1 heads were clean. F and 061C still need integration. Main `6eb15dd` and course `9c2c6ec` unchanged.

Reviewed `1bc8485` on `0140fd5`. Independently passed 101 focused agent checks with the common source from `95f9cea`, local PG16 and mocked providers. The database server stopped after verification. OpenAPI matches generation and the only schema delta is optional `ExpectedVehicle.licence_paint`. All eight original false approvals were held or invalid. Accept direct links from either direction and withhold the whole aggregate when a cited image is unsupported. J2 must check every required plate including secondary exteriors.

Additional scripted observations still accepted a named Q5 and an unrelated red exterior when linked to a valid reference and marked unknown. A family name containing plate groups separated by spaces around hyphens also passed. Assigned [the next correction](specs/056/J1-photo-evidence.md) under `efd0424`. The conservative five-digit rule also rejected an engine suffix in “308 1.6”. Keep family-only input and measure false rejections in the approved image evaluation before activation. No real photos or live calls.

### 13 December · Guest capacity integrated, public event stream started

Verified the common ancestor `612d2c5` and combined the two accepted branch heads locally at `be0dd4c`, tree `35545d67e49ff889865cf6925b25f0e2dbfbfdb9`. No conflicts, planning commits or schema changes came in. The resulting listing tree is identical to `166c0ad` and common library identical to `f9818bb`. Ran the listing checkout with that common source first on the import path and verified both paths. **75 passed** in the focused access, quota, cleanup, gate and plate-budget run on private Postgres 16.2 with pgvector. The listing owner reported 336 checks on their branch. The comparison test read 31 vehicles during the replacement transaction and 34 after commit. The active one-hour quota survives cleanup. Two hours is the expiry threshold, with startup and ten-minute cleanup passes in batches of 200. Allow for delayed passes during downtime or failure.

Repeated the encoded lookup, invalid input and unavailable table on the combined sources. Verified 200, 422 and 500 access records with a route template and no plate. The 500 error retained ProgrammingError and the request ID, without SQL or traceback. Only the local HTTP test client recorded its synthetic URL. Scratch server stopped. Proxy and instance timing remain open. Real question and watch reservations still need D and I.

Started F from the local candidate. Independently reproduced two errors in shared account cookie verification. A non-ASCII payload raises UnicodeEncodeError and a non-ASCII signature raises TypeError. A common-only owner is correcting the codec on the same base under `718e8ed`. Require it before B. Main `6eb15dd` and course `9c2c6ec` unchanged.

### 13 December · Paper theme accepted locally, shared controls started

Verified `9234046` on `ee92c5c`. Only global CSS changed in shipped code. Prices use tabular digits. Reduced motion removes transition delays and preserves animation completion events. Independently passed 27 unit and 32 Chromium cases with the offline mock, HE and EN. The owner reported 229 related browser cases. The 720 × 412 layout approximates zoom. True 200% browser zoom and component-specific focus checks stay with 061H.

Verified all 36 before images against the refreshed baseline. All 28 identical files include the 390 px seller tip and laptop composer cases, so the previous overlaps remain assigned to D and F in 061. The eight changed captures were live detail and My listings. Archived the after set, observations and harness at `~/.t3/scratch/turbobid-061b-9234046/` with a 39-file manifest, SHA-256 `846ef794205d3722abe9a9a75330d846b7f000cdb48f2760beff45dfc8dcfe14`.

Started 061C on the accepted theme, separate from F's proxy work. [061C](specs/061/C-primitives.md) owns field labels, control radii and the shared photo radius. D and E own card title and bid confirmation type. [061H](specs/061/H-responsive.md) moves 700/1000 to 768/1024 with all boundary checks, preserving the 1200 conversation split.

### 13 December · A4 exception correction verified on the common branch

Reviewed `f9818bb` on `65fc9a2` with listing `612d2c5`. Independently ran 125 common, 33 listing and nine agent checks. **167 passed** on isolated Postgres 16.2 with pgvector and mocked providers. Stopped the scratch server. No API changes. The matched route's plate parameter now selects a safe error record. The full traceback remains available for unrelated routes.

Repeated the encoded lookup, invalid input and temporary table rename on the real listing app. The service access records for 200, 422 and 500 carried only the route label. The separate 500 record retained ProgrammingError, route and the same request ID as the response. No plate, SQL parameter values or traceback appeared in those records. Response remained 500 `internal_error`. The in-process HTTP test client's own diagnostics still print its request URLs. Keep synthetic fixtures for this test. Proxy logging and future streaming responses remain unverified.

Repeat with the listing corrections before F. Checked the [F projection](specs/056/F-live-events.md) against the make map, enums and model-name matching to prevent factory-specific or vision-derived keys reaching I. Main `6eb15dd` and course `9c2c6ec` unchanged.

### 13 December · J1 first review, corrections in progress

Reviewed `0140fd5` over `0391a17`. Re-ran all 62 focused tests on isolated PG16 with mocked providers and checked generated OpenAPI. The only changed path is the photo review POST. Eight schemas were added, all previous schemas and the operation ID are unchanged, and the original request and response remain in the unions. The service still needs measured image accuracy, cost, truncation and latency before activation.

Using the existing fixture helpers and decision functions, reproduced unsupported approval of a paint-only exterior, a make-only exterior and a Q5 incorrectly called a Q3 match. A gallery with all three checks unknown could supply a reference. A change flag alone allowed conflicting paint. An incomplete vehicle identity could pass without a plate. A zero-subject detail returned digits and a hyphenated plate could appear in a model-family field. Review also found that aggregate paint indices were checked for membership without verifying the supplying image, and storage failures lacked the retry header.

Assigned [J1 corrections](specs/056/J1-photo-evidence.md) on the same service at `0140fd5` using brief `3510ed7`. The [J2 handoff](specs/056/J2-gallery-gate.md) defines transient plate vetoes, removal of invalid references, revision checks and the verified licence colour exception. J2 stays behind the corrected review and its listing dependencies. No live provider or real images used.

### 13 December · A4 access record verified, exception leak reproduced

Main `6eb15dd` and course `9c2c6ec` unchanged. Reviewed `65fc9a2` over `612d2c5`. Independently ran the 120 common checks, 33 listing checks covering HTTP conventions, registry, plate budget and quota logging, and nine agent HTTP checks. **162 passed** with local Postgres 16.2, pgvector and mocked providers. The larger database suites that failed to start in the original checkout remain outside this focused result.

Twice on fresh databases, called the listing app with an encoded synthetic plate, an invalid input and the same lookup after temporarily renaming the vehicles table in the disposable database. All three access lines used `/registry/plates/{plate}` and omitted the value. The separate 500 exception record carried it in the database parameters both times. Both scratch servers stopped. No production data or live calls. The repository Caddyfile has no explicit access log directive. Proxy error logs remain unverified because Caddy is unavailable locally.

Dispatched the [A4 follow-up](specs/056/A-guest-capacity.md) from `65fc9a2` against brief `564515a`. Repeat the failure on the combined candidate before accepting A. Check the error type and correlation ID as well as absence of raw, encoded and normalized values from every service record.

### 13 December · Demo E local corrections accepted, J1 started

Reviewed `0391a17` on `027b4a5`. Re-ran the seven affected agent test files and the eval corpus validator on a private PG16 instance with mocked providers. **492 passed**, server stopped. Verified no contract diff. Empty or malformed answers now return retryable 503 even after a seller-tool proposal. Uncited prose and unanswered unsupported actions decline. Genuine unknowns and supported partial answers retain their separate paths. Quotes must fit a contiguous eligible span. The seller exception needs a quote that makes the claim. Both E16 meanings have scripted two-turn coverage. These checks cover specific language patterns. Live parsing, semantic support and E14–15 remain unverified.

[D](specs/056/D-guest-questions.md) must prove the public and private side effects against this revision. M5 must cover retained results and recovery. Started [J1](specs/056/J1-photo-evidence.md) on `0391a17` with the agent service and its internal contract only. No live model or photo approval.

### 13 December · X2 passed locally, 061B started

Verified the parent chain from `342337d` through `f3e93ee` to `36b1826`. Trees `e2990ad` and `2670c5a74971f18fdad8114b2d6a6812905692df` match the refreshed 061A build. The verifier passed all 11 earlier probes, 52 ranked carousel cases, 268 related cases and 10 temporary interaction checks. The new J2 pair passed plus six repeats. Independently reviewed the sole added test in `ee92c5c` and reran it in both languages against the local Chromium build with retries off. **2 passed**. Verified seven of nine, Ask just before rotation, one question after 30 seconds and a rank change, a single car-specific citation and Back. The mock stored the question and the test supplied its reply. This proves routing and presentation only.

Back can restore a removed car elsewhere in the old ranking. The existing J2 target survives. [G3a](specs/056/G-bid-experience.md) must reconcile the inventory and prove recovery before R0. [061B](specs/061/B-tokens.md) started on `ee92c5c` with global styles and type only. Chromium touch emulation leaves physical devices outstanding.

### 13 December · 062F baseline accepted

Reviewed [062F](audit/062f-open-timing.md) from `2a5de8b`. Archived 22 files with hashes outside Git. Recomputed the cold, warm and Back figures and verified both targets on all 320 trials. Corrected the distinction between the URL change, action readiness and visible feedback. A repeated 404 for the same cover occurred in 30 of 40 cold broken-photo opens in phone emulation. 061D owns card fallback, 061E owns gallery and navigation feedback, and 062F repeats after 061E. No cache changes or performance claims about real phones.

### 13 December · 061A refresh verified and #298 green

Verified the two parents of `f04391a`. The first merge yields the expected `e2990ad` tree, and main adds one CLAUDE.md line. Compare X2 to product tree `2670c5a74971f18fdad8114b2d6a6812905692df`. No product or test edits from the capture run. X4 decisions, seller brief and migration files match `90c89aa`. The planning merge preview is clean. Main `6eb15dd` and course `9c2c6ec` unchanged.

Reviewed #298 at `3f367f4`. All 15 CI jobs passed with no unresolved review threads. Verified both screenshot manifests, the complete locale and size grid, the seventh car ID, owner-only guidance, partial answers, badge tips, sparse model figures and panel suppression. See the [refresh record](audit/061a-baseline.md#integrated-refresh--13-december) for remaining gaps. Keep the integrated service-citation test separate from the captured missing-answer state. The refresh leaves no design prerequisite open for 061B beyond the shared web handoff.

### 13 December · Demo A first review, changes required

Reviewed `612d2c5` from `342337d`. Independent checks passed 26/26 on fresh local Postgres with mocked providers in 57.29 s, covering the 21 guest tests, four AC5 plate cases and the updated 21st search test. The isolated database was stopped and removed. Listing OpenAPI matched. Alembic reported one head (`0034` after `0033`), Ruff and format passed for all 14 changed Python files. The preliminary merges with `027b4a5` and `3f367f4` are individually clean. Main `6eb15dd` and course `9c2c6ec` unchanged.

| ID | Review evidence and remaining work |
|---|---|
| A1 | The Builder reported 30 distinct cookies on one address, 60 searches and 30 lookups with no 429 in 1.76 s. The other 30 questions and 15 watch parses used quota reservations directly. B, D, I and M must verify actual browser and route behavior. |
| A2 | Limit, rolling recovery, churn, last-slot and signed isolation tests pass. The cleanup test at `test_guest_quota.py:373` triggers a new reservation. Cleanup in `guest_quota.py:276` cannot expire records without traffic. Verify malformed cookie fallback and settings bounds too. |
| A3 | Builder reported stalled bid/plate/browse p95 of 17/30/17 ms over 30 samples each and 30 successful plus 35 unavailable searches. This is a stubbed pressure test below M's sample floor. `model_gate.py` can admit a late wake before checking the deadline. Current gate covers find per process. Verify cancellation, strict deadline and the plate reader during publication. |
| A4 | The quota logger test shows 20 accepted searches and zero downstream calls on refusal. Common request logging at `middleware.py:74` still emits the plate path. Raw inputs must stay out of that logger too. Provider capacity, token costs and live latency remain unverified. |

Assigned the two disjoint [review corrections](specs/056/A-guest-capacity.md) from `612d2c5`. Listing owns retention, input validation, queue admission and the concurrency check. Common owns request log masking. Review both before the next listing writer. No live spend or production change.

### 13 December · Touch correction verified on the PR head

Reviewed #298 `3f367f4` against `a27f363`. The capture handlers in `web/src/components/home/car-press.ts:25` track the car at pointer down. They prevent focus and activation when a touch lifts on another car. The keyed Ask, full-card link and no-car fallback carry the marker. No timer or route changes. A cancel clears the press and keyboard activation bypasses the pointer check.

Independent checks on the exact head passed 62/62 masthead unit tests and 15/15 RC-2 Chromium tests with no retries on mock ports 3110/4110. The HE/EN tests at `web/e2e/ranked-carousel.spec.ts:501` verify the lift location, resume the clock, and check the URL, history, network requests, conversation and rotation. Ordinary taps, subsequent deliberate taps, keyboard recovery, same-car reorder, cancellation and mouse release also passed. The Builder reported the four expired-car touch cases failing before the fix and 75/75 passes over five repeats after. No-car fallback has unit coverage. Physical touch devices and other engines remain unverified. At review CI had four passing jobs, nine pending, no failures and no open review threads.

The merge preview of `342337d` with #298 yields tree `e2990ad781a03879fec429c2fdbfcc8b86ebf171`. Its six changed files are confined to web. Main advanced to `6eb15dd` through #300, changing only the test instructions in CLAUDE.md. Course `9c2c6ec` is unchanged. Separate Opus 5.5 medium assignments are checking the combined X2 journeys and refreshing 061A evidence from that same sequence plus main. Compare final trees and check the seventh car's service citation after the rank change. Start 061B on the reviewed combination.

### 13 December · Demo E first review, changes required

Reviewed local commits `58c44cb` and `027b4a5` from `90c89aa`. Twelve files confined to agent, evaluation and the fragment. No public schema, prompt, judge or model changes. Merge previews with the plate tests and the focus correction are individually clean. The Builder reported 1,089 agent and 168 eval passes, plus 51 auction and 165 search and plate checks in listing. On the original head I independently passed the 177 new agent tests on isolated Postgres, nine corpus checks, lint on changed runtime modules and the agent OpenAPI check. The temporary database is stopped. The Builder's 31/110 pre-change misses used deliberately scripted replies and do not measure model quality.

| Acceptance | Current review |
|---|---|
| E1–2, E4, E6, E9, E12 | Scripted checks passed. Retain end-to-end ownership for listing filters and auction values, web input and navigation, translation and guest visibility. |
| E3, E5, E7, E10, E13 | Changes required. Reproduced a seller attribution accepted with only “new tires” as evidence for an accident-free claim. Also reproduced a contraction missed by the advice check, an instruction marker surviving a note, and a quote assembled across a removed instruction. Original scripted probes alone are insufficient. |
| E8, E11 | The passing tests currently accept `not_provided` on uncited off-topic prose and malformed provider output. That can initiate a seller relay. [ADR 015](adr/015-demo-contracts.md) requires refusal for the former and a retryable failure for the latter. Demo D verifies both routes and actual side effects. |
| E16 | Explicit sporty manual plus exact seats passes on scripted agent input. Its test helper constructs the two turns. Add the original subjective “fun” case in both languages under 048 B076. Verify the real browser request, listing join and refusal recovery in M5. |
| E14–15 | Live performance, answer quality and human citation review remain unverified. |

Assigned the agent-only corrections against `027b4a5` using brief `16d884c`. Recheck the corrected head before handing agent-service to J1. Keep the separate research additions in `2fadf09` deferred. Main `a8b267d` and course `9c2c6ec` unchanged.

### 13 December · Plate query budget verified at 342337d

The sole difference from `90c89aa` is `services/listing/tests/test_plate_stats_budget.py`. Independent verification on fresh local Postgres passed all seven checks in 11.26 s. The four plate cases, detail lookup budget, reader during mileage swap and rollback after a failed comparison publication all passed. Ruff, format and diff checks passed. One Pydantic deprecation warning. Stopped and removed the isolated test database.

Each eligible request issued one comparison read using equality on make code, model code and year, even for missing and stale rows. Six ineligible cases issued zero. No comparison history, publication table, grouped or percentile query, Python socket connect or AWS client operation was observed during those requests. This checks the query shape without assuming a physical plan. The Builder also verified that a duplicate read failed the test. Its full listing run passed 1,275 tests including the new cases. Keep that count separate from the earlier common/listing run.

The Builder measured 0.303 s for one 100-vehicle fixture load and publication. Three fresh client lookups took 60.2, 118.3 and 14.2 ms. These samples establish neither a p95 nor the 60-minute instance load target. `test_registry_load.py:335` covers a mileage swap. `test_model_publication.py:193` checks rollback. Neither directly observes the public comparison during its own uncommitted replacement. Include that check in the next integrated listing verification after Demo A. No second listing writer while A runs.

### 13 December · Batch 1 and carousel touch correction

Tomer authorized continuation across batches without another start message. Assign each free service after reviewing its prerequisites. Keep local branches isolated and validate the combination before release. Main `a8b267d` and course `9c2c6ec` are unchanged.

| Owner | Work in progress | Review boundary |
|---|---|---|
| Demo E | Agent and eval from `90c89aa`, using the E1–16 brief at `1252d73` | Check HE/EN reliability, evidence and the two-turn exact-seat case. Listing and browser findings go to their owners. |
| Demo A | Listing and settings from `342337d`, using the A1–4 brief at `75bf897` | The only change from E's base is the AC5 test file. A implements the optional session check and quota accounting. B replaces the guest page-load 401. D and I must exercise their actual routes after integration. |
| 059B | Touch handling on #298 from `a27f363` | Rerun X2 on the corrected combined head with settled navigation and history checks. Refresh affected 061A views before 061B. |

Reviewed `a27f363`. The focused element is now checked against actual masthead containment after a list change. Independent checks passed 131 home unit tests and 12/12 Chromium focus cases in HE and EN without retries. CI was still running at review. The previous touch pass on a paused clock is inconclusive. The Builder observed replacement history entries in eight of eight attempts on the original head. Treat both Ask and the car link as blocked until the settled touch checks pass. Focus recovery and touch target identity are separate.

Reviewed the AC5 test-only commit `342337d`. It records SQL during fresh public requests and checks full-key equality, missing or stale data, unsupported cars and external calls. Keep execution evidence separate from inspection. Merge preview of that base and `a27f363` is clean. Neither the provisional web head nor the planning packet belongs in the backend change sets.

### 13 December · X3 offline suites passed, plate query count pending

Backend `e07f08a` and web `99e5116` both resolve to tree `9ea06e1751bbc008330949b3bf6094736bef551f`. Verified an empty diff. The X3 report's duplicate ADR number and missing 056 apply to that tree. The later X4 candidate `90c89aa` includes #288 and the correction. Its only non-docs difference from X3 is a module docstring reference.

The Builder ran against isolated Postgres 16.2 with pgvector 0.6.2, mocked external dependencies and fresh migrations. Full suites passed 1,380 common/listing, 912 agent, 202 worker, 16 scripts, 159 evaluation and 75 deploy tests. Total 2,744 passed, zero failed, 90 skipped (one Linux-only worker test and 89 deploy checks requiring Linux or Caddy). Exclude focused reruns from totals. Private text line and branch coverage reached 100%. The listing suite took 22 minutes. This measures the tests only. The temporary database is stopped.

Independent checks on the same files passed both OpenAPI checks, Alembic heads (listing `0033`, agent `0006`), 65 changelog fragments and 34/34 Vitest cases across ModelStatsPanel, PlateLookup and SellChat. Main `a8b267d` and course `9c2c6ec` unchanged.

| 060 acceptance | Local evidence |
|---|---|
| AC1–2 | Passed on real Postgres. Group boundaries, unique votes, coverage and skew in `test_model_comparisons.py`. The HE/EN panel tests include sparse readings and withheld medians. |
| AC3 | Passed. See `test_model_publication.py:93,150,213` and agent `test_model_stats.py:163,187,221,235` for retry, partial and stale publications, corrected evidence and recovery. |
| AC4 | Passed on mocks. Plate response and import exclusion at `test_model_publication.py:223`, display at `ModelStatsPanel.test.tsx:22`, `PlateLookup.test.tsx:200` and `SellChat.test.tsx:59`. |
| AC5 | Partial. Detail SQL count at `test_check_progress.py:235`, concurrent reader at `test_registry_load.py:335`. Plate route `registry_routes.py:50` calls the shared reader, which uses the three-column primary key in `model_stats.py:52`. Assigned a test-only follow-up to count actual statements on eligible, unavailable and unsupported requests. The 60-minute full-load target remains unverified at instance scale. |

### 13 December · X4 verified on the local candidate

Verified that `08677fc` joins `99e5116` and #288 `2fb32b1` at expected tree `d9e2037fbd9da612ffafa36b4b0d956c394a6f46`. Correction `90c89aa` matches the packet's ADRs 013 and 014, both data notes and the complete 060 spec. The only change outside docs is the ADR number on line 1 of the listing model comparisons docstring. No runtime changes.

Integrated the docs-only #288 head into the local planning branch at `f8fe1f1`. Kept the link to ADR 015 on line 3 of 056, the private guidance rule and the historical status entry. A merge preview with `90c89aa` now gives tree `959240a28a236b3dccbbf71af3301c9dcd5514e7` with no conflicts or changes outside docs relative to the corrected candidate. One index row each for 056 and 057. No conflict markers or stale registry references. The migration files declare 33 listing revisions with head `0033` and six agent revisions with head `0006`. X3 owns actual database execution.

After the carousel correction, combine the reviewed heads, include #288 and apply `90c89aa` once if absent. Repeat the X4 checks against that revision. Keep the test-only probes and planning history out of product branches.

### 13 December · Combined web acceptance blocked on focus loss

Local product candidate `99e5116` combines #297 `f6e345e`, #298 `77bf44f` and #299 `711a37c` in that order. Compare X3 against tree `9ea06e1751bbc008330949b3bf6094736bef551f`. The separate commit `f4f33c1` adds only the eleven X2 probes. The Builder reported 757 unit tests, 258 focused browser checks and all 437 existing Chromium tests passing on mocks. Static checks, build, both OpenAPI checks and the single migration heads passed. J1, J3, J4 and J5 passed the covered journeys.

Independently reran all eleven probes on the production build with the local mock at 3871/4871 and no retries. Confirmed five passes and six failures. In HE and EN, focus Ask or the card link on the ending car, move the pointer away, advance 31 minutes, then wait 5.1 seconds. Focus moves to the body but rotation stays paused. Clicking outside also fails. Tabbing back in and out restores rotation. Held touch cancellation and the language-switch probe pass.

The removed keyed child can miss the blur that resets the focus flag. The #298 owner has the correction. Keep the keys that prevent a held press switching cars. Verify the full [X2 rerun](specs/062/A-integration.md) on the corrected combination. Existing checks split the seven-car question and ranking scenarios, so J2 still needs one service question with a changed rank. Desktop mocks leave device behavior, 200% zoom, tooltip behavior after switching languages, offline recovery and restart unverified.

X4 preview of #288 `2fb32b1` on the candidate merges cleanly to tree `d9e2037fbd9da612ffafa36b4b0d956c394a6f46`. Previewing the planning packet directly on the product candidate finds one conflict in 060. The registry decision and spec differ only in the ADR number. Assigned a local correction to keep 013 for selling and use 014 for registry throughout, including the module reference. Reapply and verify on the corrected product candidate.

### 13 December · Demo L state checks verified

Integrated `5a02020` on the baseline web tree from `a8b267d`. Verified both archived hashes and reproduced the [report](audit/demo-l/comparison.md) twice. Checked each role, language, width, link destination and stub sequence across 28 supplementary records. The four checks pass with the supplement and report unobserved without it. Baseline 119/124, supplement 4/4, 72/129 checklist rows observed. The five failures share the F13 mock cause. Leave full-page recovery, populated bell retry, the closed owner case and device checks open. The CV15 link box needs a hit-area check.

### 13 December · 059D merged main and combined acceptance started

Reviewed `f6e345e` against parents `69c002f` and `a8b267d`. The 27-file change retains the private lookup and the single ownership-aware subject registration. Both catalogues parse, both sides of requirements and course edits survived, and the redacted public projection and tests are unchanged from `69c002f`. Diff check clean. Resolved the owner-guidance review finding after checking both roles.

Independent `npm.cmd test -- src/components/questions src/components/conversation` passed 176/176 across five files. Chromium passed 6/6 without retries on a production build using mock ports 3317/4317. Covered C4 owner and closed-car recovery in HE/EN, AC-36 relay and reply, and BA-4 public redaction and private guidance. The Builder reported 697 unit, 99 plus 64 browser passes, clean contracts and static checks. Its database run failed at fixture setup without Postgres. Carry that gap into X3. [CI run 49136587259](https://github.com/Tomer232/TurboBid/actions/runs/49136587259) passed 15/15 at `f6e345e` against `a8b267d`. The eight required checks were lint, agent, worker, eval, infra, deploy files, aggregate listing and aggregate web. Change detection, both Postgres shards, web static and all three Playwright shards passed as well. The seller privacy finding remains resolved, with zero unresolved threads. X1 accepted for #297. The combined build still needs X2–X4.

The #297 and #298 merge preview produced tree `8c403cef98c145af368693506cb72b699d43c863` without conflicts. Assigned independent X2 web and X3 backend checks on the same local sequence, adding #299 `711a37c` last. Compare final trees, OpenAPI, migration heads, same-day correction and recovery before sign-off. Both data notes match. #299 still uses the superseded registry ADR number in its filename, 060 spec and model comparisons module comment. Reconcile these in X4 while retaining the additional 060 review requirements. No change to main.

### 13 December · Demo L comparison and state review

Integrated the audit scripts from `b357fae` and reproduced the generated comparison against the archived capture. Excluding 26 invalid attempts leaves 628 records and 9,762 control occurrences. Reviewed the 55 uncertain placements and corrected role coverage for camera, authenticated visits to account forms and buyer removal of their own question. Regenerated the [report](audit/demo-l/comparison.md) with zero role discrepancies. The baseline matches 70 of 129 rows. The other 59 need different states, devices, or later builds.

Five of the seven failed presence checks come from F13. The other two looked for CV15 on direct navigation with chat closed. Independently ran the four HE/EN Chromium C4 owner and closed-car cases on the baseline web build with mock providers. All passed in open conversation. H15 is a separate unobserved branch. A 200 profile payload from the mock does not exercise Retry. Verify rejected load and successful recovery separately from the F13 check.

### 13 December · Demo L inventory review

Verified identical web trees at `a8b267d` and `e26ef0f`. Archived the raw local capture and reproduced the [comparison](audit/demo-l/comparison.md) from 654 unique records and 10,478 visible occurrences. The first comparator returned 67 IDs from 129 checklist rows. HM8 absorbed HM3 and AC8. Assigned a separate correction to the audit tooling. The Builder reported 662 Vitest and 411 mock Playwright passes on the baseline. Neither suite establishes final L1–4 acceptance.

Recounted 32 overflow records, 20 notifications exceptions and 40 non-owner seller pages without headings. Updated [owners and retests](specs/056/L-interface-audit.md), including the difference between protected return language and ordinary sign-in. Kept browser sharing and the existing enlarged viewer in scope. No new standalone Share control inferred from the inventory.

### 13 December · 059B Ask press verified on `77bf44f`

The Builder reproduced wrong-car navigation on `007002f` in Chromium and a wrong chat request in a unit test. Reviewed the three changed files on `77bf44f`. In `Masthead.tsx`, the listing ID now keys just Ask. Expiry or removal disconnects the pressed link, so release cannot target the replacement or remember it for Back. Reordering the same ID preserves the node and its focus. Browse and prefetch behavior are unchanged.

Independent review ran `npm.cmd test -- src/components/home src/components/badges` (165/165, nine files) and the rotation-boundary and held-Ask cases in `e2e/ranked-carousel.spec.ts` (Chromium 2/2, no retries, local production build and mock API on 3197/4197). The Builder reported 713 unit and 49 focused browser passes. Diff check clean. If the focused car disappears, focus can return to the document body. Check keyboard recovery and touch on the integrated build. Other browser engines and physical devices remain open.

[CI run 49134528550](https://github.com/Tomer232/TurboBid/actions/runs/49134528550) passed all 15 jobs on `77bf44f` against `a8b267d`. The eight required jobs were lint, agent, worker, eval, infra, deploy files, aggregate listing tests and aggregate web tests. Change detection, both Postgres shards, web static and all three mocked Playwright shards also passed. No unresolved review threads, no commits behind main and a clean diff check. X1 accepted for #298 at this head. A merge preview with #297 at `69c002f` identified only the known `CarQuestions.tsx` conflict already assigned to its owner. Run X2 on the combined revision after that correction.

### 13 December · 059D private seller guidance reviewed on the feature branch

At `69c002f` the correction changes nine web files plus the changelog fragment, based on `7926f22`. The PR branches from `3f64325`. Reviewed the listing projection in `questions.py:147-169,406,437,581-608`. Public answers and lists retain null suggestions. The authenticated awaiting-reply query filters by the current seller and excludes removed and settled questions. The web hook reads it without caching for the owner only, filters by listing and keys by question. The reply form remains usable on slow and failed reads. The page loads these suggestions on entry or account or listing change. It does not subscribe to new arrivals.

Independent `npm.cmd test -- src/components/questions src/components/conversation` passed 169/169 in five files on the exact revision. Checked HE/EN composition tests with null public suggestions and a private response, account and listing changes, 401/500 and late reads. The Builder reported 679 unit and 388 mocked Playwright passes. No live verification. Diff check clean.

GitHub showed zero checks and one unresolved review thread on this revision. A local merge preview against `a8b267d` found one conflict in `CarQuestions.tsx`. Keep D’s seller lookup and provider value together with C’s single ownership-aware conversation registration. The older duplicate registration and bar condition must go. Assigned this integration on #297. Recheck the combined head, both locales, guest and owner paths, CI and review disposition before acceptance.

### 13 December · B3 fixture accepted, Ask regression check assigned

At `007002f` against `a8b267d`, the 25-file PR includes public badge groups, OpenAPI, the carousel and its tests, types, messages, spec, requirements and changelog. The corrective commit changes only `services/listing/tests/test_publication.py`. Each seller creates and uploads through the same cookie jar. The third client browses and searches anonymously. Both level-2 group sets, the allowed fields and the legacy fallback remain asserted. The Builder reproduced the error at `df97bed`, then reported 14/14 publication tests and 605/605 listing shard 2 tests passing on isolated Postgres 16 with pgvector. Lint and format passed.

Independent review found identical web trees at both revisions (`50af3c5`). Ran `npm.cmd test -- src/components/home src/components/badges`, 162/162 across nine files including Ask at 4.99 s on car seven, one-use Back, badge tips and full-card press across expiry. jsdom logged two unsupported navigations. Browser coverage stays separate. Diff check clean. [CI run 49132391962](https://github.com/Tomer232/TurboBid/actions/runs/49132391962) passed all 15 checks at `007002f`, including all eight required checks. Changes, lint, agent, worker, eval, infra, deploy files, web static, both listing shards, all three mocked Playwright shards and both aggregate jobs passed. No unresolved review threads. Any subsequent revision needs fresh CI.

RC-2/CC-1 risk at `Masthead.tsx:62-95,393-418,445-446`. The card remounts by ID. The separate Ask link can be reused when expiry or refresh removes a listing during a press. Assigned a focused reproduction and conditional correction on #298. An interrupted press may cancel, but must never request another car, change its conversation or leave a stale Back target. Preserve focus when the same listing moves. Recheck the final head before X2.

### 13 December · 062C offline review

Reviewed and integrated the [presentation evidence](audit/062c-rehearsal-evidence.md) from `46bae44` against `ea9864b`. Corrected the public question route, seller forwarding, health response, test attribution, historical targets and auction fallback. E8’s recorded mean needs reconciliation. The ten segments total 900 seconds on paper. Neither timed rehearsal, phone scan, live check nor projection review has run here. P1–P3 remain unverified. Main `a8b267d`, course `9c2c6ec`.

### 13 December · 061A baseline review

Accepted the [route map and capture set](audit/061a-baseline.md) from `a070bbc` for the pre-integration baseline. U0.1 verified the hash and size grid for 31 states, two locales and three sizes. U0.2 maps 17 screen boards to ten localized page files. The 12 component boards have no visual sign-off. U0.3 records the prototype failure. Product search verification stays with E16. Independently inspected both laptop home and selling views, the mobile notifications error and its stubbed recovery. G-6 and G-7 belong to 059I with 061F regression coverage. G-14 is a mock contract mismatch assigned to 061G. Re-capture affected views after integration. Started 062C evidence preparation on local sources only.

### 13 December · Demo M design accepted with corrections

Reviewed the [release matrix](audit/demo-m-matrix.md) from `2602b4c` against ADR 015 and M1–10. Checked 42 unique requirements plus E16, reconciled the 27 partial and 15 unmapped baseline test areas, and recalculated both load variants. The 32-browser run uses 105 guest model requests and 30 lookups. Expect 21 and 12 notifications, with two and one deferred. The 30-browser run uses 102 requests, 29 lookups and 20 and 11 notifications. Exclude the API-only second seller from browser totals. Isolated test fixtures permitted. No load or product checks run for this design review. R0, R1 and live evidence remain pending. Assigned 062F to measure the pre-redesign listing path on local mocks.

### 059A · Independent review of 6159352

HR-2 corrected. Reviewed useBackScroll.ts lines 31–79, SearchResults.tsx lines 21–45, HomeSearch.tsx line 266 and the nonzero scroll journey in home-reset.spec.ts. The test opens card 15, restores 22 results within two pixels and asserts no additional find call in HE and EN across two widths. Independently ran the provider, home link and scroll suites, 24/24 passed. Diff check clean. A1–A4 pass for current scope. Browser restoration across a full reload is lost under manual restoration. Forward and physical devices remain unverified. Pending seller changes belong to I/J.

### 059A · Independent review of 0a9b4d9

- A1 and HR-1 pass for the logo. HomeLink.tsx lines 17–24 and ConversationProvider.tsx lines 215–228 reset the view without destroying history. Temporary collapse until the next buyer turn is consistent with the existing automatic opening rule.
- A2 passes for filters and history but **HR-2 fails for nonzero desktop results scroll**. ConversationShell.tsx line 77 sets scrollTop to zero on every pathname change. The Back test in conversation.spec.ts lines 276–289 scrolls only the destination car. Return from a lower result must restore the original position, including expanded results, without another find. Reproduce with a nonzero source position before fixing.
- A3 and HR-3 pass by inspection of HomeSearch.tsx lines 131–166 and HomeLink.test.tsx. Existing A4 persistence checks pass for the current scope. Save or stay remains assigned to 059I/J.
- Independently ran the HomeLink and ConversationProvider Vitest suites on this head, 20/20 passed. Diff whitespace check clean. Full final-head browser checks and CI remain outstanding. No live checks.

Builders append one dated report here per completed attempt. Include task, branch, base and head, PR, changed areas, acceptance IDs and test evidence, unverified checks and remaining risks. Do not overwrite prior reports or stage this file on a feature branch. The parent records its own review of each exact head separately.

### 2026-12-13 · 059A Builder report (Opus 5.5)

- **Branch / base / head:** `feat/059a-home-reset` · base `11972d2` · head `0a9b4d9c717c555294fc26ddcdd39dddab0be891`
- **PR:** https://github.com/Tomer232/TurboBid/pull/295 (not merged, not monitored)
- **Checkout:** `C:\Users\Solo 25\.t3\worktrees\TurboBid\t3-551454a1-a09f5b6038c19970`
- **Changed files:** `web/src/components/conversation/ConversationProvider.tsx` (`resetActiveView`, `activeView`, `claimActiveView`, logo collapse until next turn), `conversation/ConversationShell.tsx` (scroll to top on reset), `home/HomeSearch.tsx` (keyed `HomeView`, late-reply guard), `header/HomeLink.tsx` (new), `header/SiteHeader.tsx`, `header/HomeLink.test.tsx` (new, 18 tests), `web/e2e/home-reset.spec.ts` (new, 18 tests), `web/e2e/conversation.spec.ts` (A2 split), `docs/requirements.md` (W-1.a), `docs/spec.md` §3, `changelog.d/feat-059a-home-reset.md`
- **A1:** e2e in HE and EN covers URL filters, sort and hash, closed auctions, AI refinement, show more, empty search, a listing, page two, an open panel, an active search and repeated logo clicks at home. Each ends on a clean home page with zero writes. Pass.
- **A2:** `conversation.spec.ts` test at line 260 is now two journeys. Back keeps the results (finds = 2). The logo clears them, the history reopens with 3 turns, and the follow-up is sent as `{text}` only. Pass.
- **A3:** unit tests cover a late success, failure, sell intent and restore after the logo, in both orders. No reappearance, duplicate request or focus. e2e: the ctrl/meta new tab leaves the original unchanged. Pass.
- **A4:** e2e: the seller's existing drafts and the bell label survive, with zero writes. Account-switch clearing is still covered by the existing `ConversationProvider.test.tsx`. The save-or-stay rule for pending changes is **pending 059I/J**.
- **Actual results:** lint, typecheck, catalogue and style checks pass. `npm test` 640/640. Build plus full Playwright 383/383 (mock API on ports 4517/3517). Changelog check passes. Python suites not run: no backend change.
- **Not verified:** physical devices, live AWS. No explicit manual pass at 320/390/1199 px beyond the existing e2e widths.
- **Blockers:** none. Notes: the 059 docs packet is not committed in the PR (still only in the parent checkout). The worktree has no git identity; commits use the repo's existing author via `-c`.

### 2026-12-13 · 059A correction report (HR-2 Back scroll) · Builder Opus 5.5

- **Branch / PR:** `feat/059a-home-reset` · https://github.com/Tomer232/TurboBid/pull/295 · previous head `0a9b4d9` → new head `6159352eeafbcfcab70053927996fffdd1ce1ff6` (commits `c82c000` fix, `6159352` docs). Not merged, not watched.
- **Checkout:** `C:\Users\Solo 25\.t3\worktrees\TurboBid\t3-551454a1-a09f5b6038c19970`
- **Cause:** `ConversationShell` scrolled the wide page column to 0 on every pathname change. The phone/window path had no explicit restore, so the browser's native restoring could bring back a stale place after the logo. "Show more" was local `FoundCars` state and was lost when the car page unmounted home.
- **Fix:** new `web/src/components/conversation/useBackScroll.ts`. It remembers each address's scroll place together with the results identity (the answer or filters) and `activeView`. On popstate it restores that place in the column (desktop, open chat) or in the window (phone/closed chat). If the logo, a new search or a remount (account change) has invalidated the place, it goes to 0. A fresh page visit starts at the top. `history.scrollRestoration` is set to manual while mounted and restored on unmount. `Search.found.expanded` now holds "show more" (`lib/conversation.ts`, `SearchResults.tsx`, `HomeSearch.tsx`). Focus moves only on the Show more click, not on Back. The column still goes to the top when the chat opens. The logo reset and the temporary logo collapse are unchanged.
- **Red first:** the new e2e `home-reset.spec.ts` "059A HR-2 {he,en} {desktop 1366, phone 390}" uses 22 mock results, show more, scroll to card 15 (offset > 300), open it, check the listing starts at 0, then Back. On the old code it failed in all 4 runs (cards 5 instead of 22, place lost). Now Back restores within 2px, card 15 is in view, there are still 22 cards and finds stay at 2. It then opens the card, clicks the logo, presses Back twice and checks no results with `scrollY` 0.
- **Unit:** `useBackScroll.test.ts` has 4 tests: restore, stale after logo, stale after unrelated results, forgotten on remount (account) plus the manual/restore setting.
- **Results on final code (rebuilt):** lint, typecheck, catalogue and style checks pass. `npm test` 47 files, 644/644. Focused `home-reset` + `conversation` specs 56/56. Full Playwright 387/387. Changelog check passes.
- **Gaps:** native restoring is off while the app is mounted, so Back across a full reload starts at the top instead of the browser's remembered place. Not verified: physical devices, 1199/320 px, live. The forward button follows the same memory but has no dedicated test.


## 059C · Car chat · Builder report (13 Dec 2026)

- Worktree: `C:\Users\Solo 25\.t3\worktrees\TurboBid\t3-8c8bf582-896b12b5858e96de`
- Branch: `feat/059c-car-chat`, base origin/main `11972d2`, head `12345c7c297104e29cba31a9795ad8131b65ee51`
- PR: https://github.com/Tomer232/TurboBid/pull/296 (not merged, not watched)

**Built.** Ask on the carousel is a link to the car being shown. Its listing ID is fixed at the click and the click stops the rotation (`useCarousel.pause`). It sets a one-use request in `ConversationProvider`, used only when that listing's page registers it as the subject. The request is dropped for another listing or page, a 404 or error page, or after 20 s. The composer gets the focus; Chat shows first on a phone. Back features the asked car again with a full 5 s interval (`home/featured-return.ts`, restored only after `popstate`, so the logo starts at the first car). The lilac mark is always a toggle when the bar has a subject: open (even at 0 turns), close, or "Show chat" on a phone showing the page. It has a localized name and `aria-expanded`, keeps the draft, returns focus to itself, and is never a submit button. The shell keeps the scroll place across toggles, panes and resizes past 1200 px. On the seller's own car the line links to management, and on a closed car back to the live auctions. Guests keep the sign-in boundary, returning to the same car.

**Evidence.**
- C1: `web/e2e/car-chat.spec.ts` C1 (he/en, Playwright clock). Ask at 4.99 s on the last featured car, then 30 s and a focus change; the URL, subject and question POST are all that car's; no find request; Back restores it and it moves at exactly 5 s. Unit `Masthead.test.tsx` covers seven cars at 4.99 s.
- C2: car-chat C2 covers 0/1/2 turns, 10 fast round trips, a pending request, scroll >500 px kept, the draft, focus, resize across 1200 px and axe. `conversation.spec.ts` inverse assertions updated around lines 382 and 557–580. Unit `ChatBar.test.tsx`.
- C3: car-chat C3 covers a slow answer on A while B is open, B's POST carrying only B, the logo, Back/Forward and a language switch. Unit `ConversationProvider.test.tsx` checks the request is one-use and dropped on a mismatch.
- C4: car-chat covers guest, seller, closed, gone mid-navigation (404), offline retry (2 attempts, 1 answer) and phone (Chat first, focus, bar in view, axe, both languages).

**Checks run.** lint, typecheck, check:catalogues, check:styles clean; `npm test` 635 passed; `npm run build`; full `npm run e2e` on ports 3537/4537: 383 passed; `changelog.py check` and `pytest scripts/tests` pass. No AWS, live traffic or paid calls.

**Gaps.**
- Vehicle seven is tested in isolation only: the baseline features 5 cars and 059B supplies 7.
- Removal from the ranking and a price change are not driven in the e2e (the detail page never reads the ranking; bids belong to Demo G).
- Account change is covered by the existing provider unit test only.
- Physical devices, the soft keyboard and widths 320/1199 were not observed.
- Demo D is absent, so there is no private guest answer.

**Merging with A and B.**
- A #295, `ConversationProvider.tsx`: conflicts on the `compare` `inChat` line and the memo deps. Keep A's `collapsedByBuyer` rule plus `collapsed === false`. A's `setCollapsed` clears `collapsedByLogo`, so Ask after a logo reset opens correctly.
- A #295, `ConversationShell.tsx`: `usePageScroll` replaces the old pathname effect; A's `activeView` effect sits beside it.
- A #295, `docs/spec.md`: steps 4 and 5 are adjacent lines, so expect a trivial conflict; keep both texts.
- B: Masthead edits are limited to Actions/Ask and the carousel's `pause`/`initialIndex`. Ask reads its ID from the car being shown, so B's whole-feature link and seven-car query need no change. Rerun car-chat C1 after B to exercise the real seventh car.

### 2026-12-13 · 059B Builder report (Opus 5.5)

- **Checkout / branch / base / head:** `C:\Users\Solo 25\.t3\worktrees\TurboBid\t3-13335cc4-9ced6aae57324b03` · `feat/059b-ranked-carousel` · base `11972d2` · head `9a099c4cbc78eb7d653941423b691025ba11f328`
- **PR:** https://github.com/Tomer232/TurboBid/pull/298 (not merged, not watched)
- **Changed areas:** listing-service `schemas.py` (`BadgeColourOut.completed_groups`, optional), `listing_evidence.py` (copied from the same published revision), `contracts/openapi/listing.json`, `test_publication.py` (new B3 test); web `app/[locale]/page.tsx` (ranked `page_size=7`), `home/cars-on-sale.ts` (new), `home/useCarousel.ts` (ID-based selection, `hold(reason)`), `home/Masthead.tsx` (stretched h1 link with `prefetch={false}`, pointer-through photo and figures, "3 / 7" position, the badge pair as one `BadgeTip` button; `Actions` and its call site kept, `ACTION` gains `relative z-2`), `badges/BadgeTip.tsx` (new), `badges/badge-headline.ts` (`useBadgeTip`), `messages/ui/{en,he}.json` (`badges.tip.*`, `masthead.position`), `lib/api/types.ts`, `test/fixtures.mjs`, `e2e/mock-api.mjs` and `helpers.ts` (`/__listing_reads`), `e2e/home.spec.ts` (photo-link selectors updated to the photo box), `e2e/ranked-carousel.spec.ts` (new), `docs/requirements.md` (W-1.b, before W-3), `docs/spec.md` §3 step 4, `changelog.d/feat-059b-ranked-carousel.md`
- **B1:** pass. Unit tests cover 0/1/3/5/7/9 candidates, wrap, ties in server order, an expired leader, a car ending while shown, refresh by ID, a deleted selection clamped, duplicates, and the hold while a tip is open. e2e: 9 candidates show 7; the rank and ending rows keep 3 cards; exactly one `sort=rank&page_size=7` request; no extra detail reads while rotating; a failed ranked request leaves browse and search usable. The empty state is covered by the existing AC-28 test.
- **B2:** pass. e2e real mouse hit-tests: the photo, name, year, facts, price, countdown, label and blank space each open the car on show. Next, previous, bars, the badge tip, Browse and Ask each do their own job without opening the car. Enter opens it. Ctrl-click opens a new tab and leaves the original as it was. Wheel scroll does not navigate. A click at the rotation boundary opens the car that was on show.
- **B3:** web pass. Two level-2 sellers name their own groups. Every table finding in HE/EN, a conflict beside earned groups, "Unverified", pending ("Checks pending"), a level-only older summary ("Disclosure level N") and a colour-only legacy summary all tested. Every tip item is ≤3 words. Hover, focus, Escape and blur, and touch tap/outside/second tap, never navigate or rotate. e2e touch tap in HE/EN. Backend test `test_059b_b3_card_summary_names_the_groups_of_its_level` (browse/find key allowlist, legacy has no groups) is **written but not run locally: no Postgres on this machine; CI will run it.**
- **B4:** pass. e2e at 320/390/1199/1200/1366 in HE/EN: no sideways scroll, 44px targets, position under 480px of photo width and 7 bars above it, Ask/Browse on screen, photo box stable. The home, two-badges, disclosure, find and pages (axe) specs pass.
- **Commands / counts:** lint, typecheck, check:catalogues and check:styles pass. `npm test` 662/662. Build plus the full Playwright suite: 381/383; the 2 failures were axe label-in-name on `/he` and `/en`. After the fix, the affected specs rerun 142/142. ruff check and format, listing and agent OpenAPI checks, and the changelog check pass. Ports 3527/4527. No live, AWS or paid calls.
- **Gaps:** Python DB suites not run locally. No physical devices. The full 383-test suite was not rerun after the axe fix; only the affected specs were.
- **Integration risks:**
  - 059C edits the same `Masthead.tsx` (`Actions` and `AskAction`) and `useCarousel.ts` (`pause`, `initialIndex`).
    - C's `pause()` maps to `carousel.hold("opening", true)`.
    - C's `initialIndex` must seed the `{ id, position }` selection, since `useCarousel` now takes `ids`.
  - C's Ask control already sits above the stretched link via `ACTION`.
  - 059A's W-1.a row may sit next to W-1.b.
  - `docs/spec.md` §3 step 4 is replaced with B's sentence; A's logo sentence was not present on this base.
- **Blockers:** none.


### 059C correction (13 Dec 2026), PR #296 head `ffa2bc57028f9a7b2db3d62050976ce60b38ded2`

- **Merge.** origin/main `3f64325` (059A) merged into `feat/059c-car-chat` as `3f5db45`; no force push. Tests are in `ffa2bc5`.
- **Conflicts, both specs kept.**
  - `docs/spec.md`: step 4 keeps A's wording; step 5 keeps C's.
  - `ConversationProvider`: a comparison shows in chat when the buyer explicitly opened it, or after two turns unless the buyer collapsed it (A's `collapsedByLogo` does not count as a buyer collapse). `resetActiveView` also cancels an outstanding Ask request and forgets the carousel return.
  - `ConversationShell`: A's `useBackScroll` owns every change of page. C's `usePageScroll` only keeps the place across open, close, pane switch and 1200 px on the same page; on a page change it reads the place A restored. The logo-top effect still runs last.
- **Scroll fixes.**
  - `useBackScroll` takes a `Scroller` (`window`/`chat`/`column`). While a narrow screen shows the chat pane, it no longer records the window's scroll as the page's Back place, and it does not restore into the chat pane.
  - Across 1200 px, CSS changes layout before React. The browser clamps the scroll in that gap, and that value was being recorded; it is now skipped.
- **featured-return.**
  - The return is tied to the home page the Ask was made on (path and query).
  - It is used once, by the next carousel mount, whether or not the buyer came back through history.
  - The logo's reset forgets it.
  - The server render never reads `window`.
- **New tests.**
  - Unit: return used once; logo reset then popstate starts at the first car; another home query starts at the first car; logo reset spends an Ask; Ask after the logo opens.
  - e2e: Ask on a later car, logo, ordinary car, Back → first car; Ask after the logo opens and focuses; after Back restores the place, the toggle keeps it on the desktop column, at 1199 px (Results pane), and at 1200 px; the existing C2 now crosses 1199/1200.
- **Checks run.** typecheck, lint, catalogues, styles clean; unit 662 passed; changelog check passed; build. Full e2e on ports 3537/4537: **411 passed**, including all of A's `home-reset` and C's `car-chat`. No AWS, no merge.
- **Still open.** Seven-car integration waits for 059B. Physical devices were not tested.

### 2026-12-13 · 059D Builder report (Opus 5.5)

- **Checkout / branch / base / head:** `C:\Users\Solo 25\.t3\worktrees\TurboBid\t3-399924d4-f730bf44809a9082` · `feat/059d-buyer-answers` · rebased on `3f64325` (after #295) · head `7926f22c765a54c6a966c96021993bf14bc6897f`. Merges cleanly with current main `a8b267d` (#296, 059C): no file conflicts and no new suggestion call sites.
- **PR:** https://github.com/Tomer232/TurboBid/pull/297 (not merged, not watched). GitHub CI: all 15 checks pass.
- **Commits:** `3c236b2` listing projection · `8e1dfa1` agent prompt · `7926f22` web renderers, docs, changelog.
- **Changed:** `listing/questions.py` `question_view(..., for_seller=False)`. `suggested_document_type` is null on the public list and in the asker's POST response. It is kept on awaiting-reply, reply, accept and edit. `schemas.py` adds a field description, and `contracts/openapi/listing.json` is regenerated (description only, no schema or migration change). `agent/prompts/assistant.md` gets three new rules: open with the fact, no document or badge/score coaching, and the ask_seller type is never repeated in prose or the note. The `ask_seller` description says only the seller sees it. Web: `NotProvided` and `UnansweredNote` no longer take a suggestion, so `AnswerCard`, `TurnReply` and `QuestionItem` ignore legacy values. The new `SellerSuggestion` shows only to the seller and only on awaiting questions, in the seller's page language. Catalogue: `question_language.not_provided` is "This listing doesn't say." / "אין מידע במודעה.", plus `sent_to_seller` "Sent to the seller." / "נשלח למוכר." and `questions.seller_suggestion`. `would_answer` is removed. `docs/requirements.md` rewrites Q-4 and adds Q-4.a. `docs/spec.md` changes the §5 Q&A row and §8 row 2; §3 step 5 is left to A–C. Changelog `changelog.d/feat-059d-buyer-answers.md`.
- **D1:** `services/agent/tests/test_buyer_answer_content.py` cases service-en/he: answered, 2 fact citations to the dated invoice, no suggestion. Cases gearbox-en/he: not_provided, sentences empty, `garage_invoice` kept for seller routing only. Pass (scripted Bedrock).
- **D2:** the same module, 10 rows × HE/EN = 20 cases: partial, seller statement, coverage gap (badge-cited, never accident free), badge question, policy number (declined), insurance cover (not_provided, no type), unrelated (declined), price advice (declined). The pairing test asserts every row has both languages. The prompt test checks the rules. 22/22 pass. A live price is the 054 auction path, which is unchanged and covered by the existing suites. Pass, with the scripted model only.
- **D3:** `web/src/components/questions/BuyerAnswers.test.tsx` injects `suggested_document_type: inspection_report` into: the expanded list (not_provided, partly_answered, accepted_by_seller × en/he × buyer/visitor), the reopened `TurnReply`, the compact `AnswerCard` and a translated Hebrew question. No coaching text appears in either language. The seller keeps the suggestion in the awaiting page, on their own listing only for awaiting questions, in Hebrew too, and not for `other`. e2e `questions.spec.ts` AC-36: the buyer sees the plain line and the seller sees the Hebrew suggestion. Pass.
- **D4:** web: signed out, pending, failed, declined, 503 and 429 never show "sent". A forwarded question shows it once and is listed once. Listing: `test_059d_d4_one_relay_gives_one_question_and_one_notification_each_way` covers a 401 visitor, then 503 and declined with 0 `question.forwarded` and an empty public list. A relay gives 1 public question, 1 forwarded and, after the reply, 1 answered; a second reply gets 409. The reply stays public. `test_059d_d4_the_document_suggestion_reaches_only_the_seller` checks that the asker, a visitor and the seller's public list get null, while the inbox and reply response keep it. Pass.
- **D5 / commands (local, mocked):** Postgres 16.2 + pgvector, embedded via a scratch `pgserver` venv on 127.0.0.1:55459. It is not a project dependency, and tzdata was copied in because the bundle lacks it. Test DBs are `turbobid_059d_test` and `turbobid_059d_test_agent`. Results: `uv run pytest libs/common/tests services/listing/tests` 1321 passed. `services/agent/tests eval/tests` 1057 passed. `ruff check` and `ruff format --check` clean. Changelog check OK. `listing.openapi --check` and `agent.openapi --check` OK. Web: lint, typecheck, check:catalogues and check:styles pass. `npm test` 667/667 on the rebased head. Build OK. Playwright 387/387 on 3547/4547. Worker suite not run, since there is no worker change; CI ran it green.
- **Evaluation coverage difference:** the paired cases check pipeline routing with a scripted model. Live prompt compliance (no coaching in generated prose, answer quality, judge) is **unverified**, because there was no paid run. Demo E's regression list is not on main yet, so the 20 cases are in the agent test module, ready to move into it. The judge, thresholds and sets are unchanged.
- **Gaps:** "Ask the seller" is not shown, because auto-forward is the only supported path. Guest questions wait for Demo D: signed-out ask is still 401 → sign-in, and that is tested. The seller's own listing page reads the public list, so there the seller sees no suggestion. The private suggestion shows in the awaiting-reply inbox (and on the seller's listing only from data the seller's routes return).
- **Risks:** when 057 stored translations lands, its `question_view` changes must keep `for_seller`. 057 translates only question text and seller replies, never generated prose. Web e2e needs `LISTING_API_URL` set at build time, because `next.config.ts` rewrites at build. My first two local e2e runs failed on sign-in for that reason alone; the rerun with the variable set passed 387/387.
- **Blockers:** none. No AWS, live or paid calls. Sibling services and shared DBs were not touched.

## 059B correction (Builder 059B, 2026-12-13)

- **PR / head:** https://github.com/tomer232/turbobid/pull/298, head `df97bed6cf805dd44e24b9d8eb1679e327e793ec`. Merged origin/main twice: 059A (3f64325, merge b8fffaf) and then 059C (#296, a8b267d, merge df97bed). Not merged to main, not watched.
- **RC-4 per-badge tips (c9d8c5c):** Seller and Car are separate `<button>`s, each min 44×44px. Hover, focus or a tap opens only that badge's tip: the earned Seller groups plus conflict/unverified, or the Car finding. Escape, outside tap, blur, the other badge or a second tap closes it. There is no `aria-label`; each name comes from its mark's `role="img"` label (axe label-in-name passes).
  - HE 320: narrower pair gap `max(0, min(3.2cqi,16px)-8px)`, `justify-end ps-2` inside each button, text column `px-2` under 340px, figure gaps 3px under 310px. 320/360/390 fit in HE and EN with the countdown intact.
  - Only HE 1200 beside the chat lacks room (row 294px, needs ~298px). There the badge pair wraps as a group to its own row below the figures (flex-wrap), with no overlap or overflow; `home.spec` asserts the wrap happens there only.
- **Expiry / press safety:** `CarOnSale` is keyed by listing ID. When the shown car changes, its link and tips remount: a pointer-down on the old car cannot complete as a click on another car, and an open tip closes. `BadgeTip` releases its `tip:<badge>` hold on unmount, so the carousel never stays stuck.
  - Found and fixed while testing: after an expiry the selection still held the expired ID, so a later refresh clamped to the wrong car. The selection now adopts the shown car's ID and position.
- **Codex review findings (both fixed, threads resolved):** (1) a second expiry timer reused the original skew, so later ends never fired; the server offset is now taken once per snapshot. (2) the stored position went stale after a reorder while held; it is reconciled to the shown index.
- **059C integration:** `useCarousel(ids, initialPosition)` takes C's `returnIndex`, and `pause()` = permanent `"opening"` hold. C's Ask `Link` got `prefetch={false}`: without it, B1's no-fan-out e2e check caught 7 car-page reads while rotating. That attribute is the only change to C code. Docs: requirements W-1.a/W-1.b/W-2.a; spec §3 B step 4 + C step 5.
- **Tests (local, mocked, web 3527 / mock 4527):** lint, typecheck, catalogues and styles pass. `npm test` 710/710. Full Playwright run on the merged head: 434/435; the one failure was the Ask prefetch, now fixed. After the fix, ranked-carousel + car-chat + home + pages(axe): 109/109. Before the 059C merge the full run was 411/411. Changelog check and `listing.openapi --check` pass.
- **Backend gaps:** no local Postgres, so `services/listing/tests/test_publication.py::test_059b_b3_card_summary_names_the_groups_of_its_level` and the DB suites run in CI only (it collects locally).
- **Blockers:** none. No AWS, live or paid calls. Shared DBs and sibling processes were not touched.
