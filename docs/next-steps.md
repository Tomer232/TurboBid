# TurboBid · 13 December build queue

**Target** · Tuesday 15 December staff review with a verified working revision. Wednesday 16 December live demo with the full Photo Finish redesign, tested end to end after the final design changes. **Started 13 December.** See the [dispatch log](059-progress.md) for current owners and blockers. Local mocks only.

Tomer confirmed **chat-first selling, no Sell tab, design for styling, full redesign before Wednesday, release tests repeated afterwards**. Use this page for assignments. Follow [the demo contracts](adr/015-demo-contracts.md), [selling decision](adr/013-chat-first-selling.md), [registry decision](adr/014-registry-comparisons.md), [42 demo requirements](specs/056/requirements.md), [059 journeys](specs/059-home-and-selling.md) and [061 visual overrides](specs/061/README.md). Earlier scheduling notes and the supplied canvas instructions yield to these decisions.

## What changed today

Israel time, 13 December. Synced through `6eb15dd` on main. #300 changes local test scope only. Course `9c2c6ec` unchanged. [Review evidence for A–D](059-progress.md).

| State | Work | What to verify or preserve |
|---|---|---|
| Merged | #282 badge emphasis, #281 five-seat family search, #283 session return, #284/285 plate-first selling, #286 seller action labels | Preserve intentional returns, lookup before asking terms and specific corrections. #280 predates midnight locally. |
| Merged | #287 confirmed listing deletion, #289 stored translation **spec only**, #290/291 badge captions, #292 Show more and top match, #293 reversed VIN runs, #294 undated odometer fallback | Remove stale deleted cards and evidence. Preserve every eligible match. Recheck the Audi licence and dashboard against their actual source dates. |
| Merged | [059A](specs/059/a-home-reset.md) #295 and [059C](specs/059/c-car-chat.md) #296 | Logo clears search, Back restores scroll, Ask pins that car and the purple control toggles. Retest with car seven. Merged differs from verified live. |
| Open | [#288](https://github.com/Tomer232/TurboBid/pull/288) seller wording spec, [#297](https://github.com/Tomer232/TurboBid/pull/297) [059D](specs/059/d-buyer-answers.md), [#298](https://github.com/Tomer232/TurboBid/pull/298) [059B](specs/059/b-ranked-carousel.md), [#299](https://github.com/Tomer232/TurboBid/pull/299) [060](specs/060-registry-insights.md) | [062A](specs/062/A-integration.md) reconciled the index and the question-page conflict. #298 focus and touch corrections passed focused checks and 15/15 CI jobs at `3f367f4`. X2 passed on `36b1826`. X3 offline suites passed on `99e5116` before the AC5 test and registry docstring correction. AC5 plate query counts passed at `342337d`. Include the comparison reader during publication in the post-A listing run. X4 passed locally with #288 and `90c89aa`. ADR 013 governs selling, ADR 014 registry comparisons and ADR 015 shared contracts. |
| Research delivered | [Registry baseline](data/registry-insights-2026-12-13.md), [national results](data/israel-fleet-findings-2026-12-13.md), standalone interactive explorer | [062H](specs/062/H-registry-visual.md) checks the existing visualization. 060 uses stricter cohorts, medians, coverage and successive successful load dates. Withhold biased mileage, never infer an individual car’s history. |
| Unverified | [Last successful deployment](https://github.com/Tomer232/TurboBid/actions/runs/49101147397) `11972d2`. #295 and #296 deploys failed. [Latest failure](https://github.com/Tomer232/TurboBid/actions/runs/49124627352) timed out connecting over SSH. | Do not assume a running revision or cause. [062B](specs/062/B-release.md) owns recovery and Audi proof after live work resumes. No mock-demo outcome was supplied. Record actual findings separately. |

## Integration and baseline assignments

**Current base** · Local `integrate/demo-batch-5` is at `5b8107f`. Web matches `442ec8d` and services match `b4be070`. The [gallery service and browser](specs/056/J2-gallery-gate.md#batch-6-ownership-and-shared-interface) started separately from this revision using the same interface at `769f0ca`. [Evidence](059-progress.md).

| Owner | Remaining acceptance |
|---|---|
| 059E | Accepted locally at `442ec8d`. Preserve per-language edits and legacy titles through intake and promotion. Repeat the bilingual cases when the chat preview changes. |
| 059F | [Private intake](specs/059/f-private-drafts.md) accepted at `5b8107f` with 148 focused passes. Keep writes off until file handoff and chat recovery work. Preserve the original destination on replay and return 404 if it was deleted. |
| J2 service | Local `integrate/demo-j2-service` at `04cb6f6f` combines [lifecycle](specs/056/J2-gallery-gate.md#service-corrections-after-independent-review-of-07c346db) at `8e5a68c4` with the [reply correction](specs/056/J2-gallery-gate.md#contradictory-accepted-decisions-on-be466251) at `6f8df174`. Keep reviews off by default. |
| J2 browser | Verified recovery at `5abebd97`. [Document upload during gallery refresh and mock alignment](specs/056/J2-gallery-gate.md#browser-and-service-agreement-after-5abebd97) remain open. Repeat combined journeys before accepting batch 6 and the 059G handoff. |
| 059G | [Draft attachments and conversion](specs/059/g-draft-files.md#service-handoff-from-04cb6f6f) started from the integrated service. Listing and worker only. The browser correction can proceed independently. Recheck both on the same revision before accepting conversion. |
| Parallel work | Reuse the shared UI, bids, announcement and watch work based on batch 5. Previewing `eeb265e4` with `5abebd97` found five web conflicts. Later `ac171228` changes only the paged standing test. Check for newer corrections before integrating. [Reconciliation notes](059-progress.md#14-december--gallery-refresh-and-parallel-work). |
| B server | Accepted locally at `a0878fb`. All four registration races, the same-subject control and the registry reader passed on `8b9a9f1`. The fresh database log recorded zero email constraint errors or fixture addresses. B4 remains deferred. |
| B browser | Accepted `47d5915` and `e0f17a4` together on `c994fed`. Standard build, 135 unit and 62 Chromium checks passed. Keep one notice before both registration actions and retain the email description through 061G. |
| F2 | Accepted locally at `114f598`. All 62 independent lifecycle, load, cleanup and replay checks passed. Preserve prompt shutdown during pruning. |
| F3 and F4 | Strict 30-minute local F3 passed at `849b218`. Repeat delivery and resource checks in M8 on the integrated and redesigned builds. F4 needs the deployed proxy and separate devices when live work resumes. |
| J1 | Accepted locally at `c79da2b`. The real service handler preserved all 12 request IDs without exposing the digit group elsewhere. J2 still owns the publication gate. |
| 061C | Accepted locally at `bde2d8b`. Both locales passed the real edge and neighbor checks. Repeat after 057 and in 061H. |

The batch 2 checks passed for listing migration `0035`, agent `0006`, both contracts, guest bootstrap, local proxy framing and both locale journeys. Batch 3 includes listing migration `0036`. Carry its session changes into 059E and check publication titles against the F event payload. [G3a](specs/056/G-bid-experience.md) must remove stale deleted cars on Back before R0. Advance each independent assignment as its prerequisites pass.

| Owner | Baseline work | Exit |
|---|---|---|
| Existing PR owners with one Architect | [062A · Integration](specs/062/A-integration.md) | X1–4. Preserve both sides of existing conflicts and record reviewed heads. |
| Design reviewer | [061A · Canvas inventory](specs/061/A-baseline.md) | [Baseline reviewed](audit/061a-baseline.md). 156 refreshed captures verified on `f04391a`. Use them with the 114 unaffected originals. Component sheet comparisons remain unverified. |
| Usability reviewer | [Demo L · Inventory only](specs/056/L-interface-audit.md) | [129 checklist rows](audit/demo-l-controls.md) reviewed. 72 rows observed. All four supplementary checks passed. 061G owns the five F13 failures. L1–4 still need the integrated build. |
| Test reviewer | [Demo M · Design only](specs/056/M-release-tests.md) | [Matrix accepted](audit/demo-m-matrix.md). All 42 requirements plus E16 are mapped. Execution pending. |

[062C · Presentation](specs/062/C-presentation.md) has a reviewed [evidence pack](audit/062c-rehearsal-evidence.md). P1–P3 await actual projection, device scans and two timed runs. Confirm the introduction, language, slot and room. The [062F baseline](audit/062f-open-timing.md) is verified on local mocks. 061D owns failed card images, 061E owns gallery recovery and pending feedback. Keep the route and cache policy unchanged.

## Dependency map

```mermaid
flowchart LR
  X[Existing PR integration] --> A[Demo A capacity]
  X --> E[Demo E reliability]
  X --> F[Demo F events]
  A --> B[Demo B auth]
  E --> V[Demo J1 vision]
  V --> J[Demo J2 gate]
  F --> J
  B --> D[Demo D guest answers]
  E --> D
  D --> Q[056 seller copy then 057 translation]
  B --> G[Demo G bids]
  F --> G
  G --> H[Demo H banners then I watch]
  X --> T[059E title then F intake]
  T --> U[059G files]
  J --> U
  U --> S[059H plate then I chat]
  B --> S
  S --> K[059J journeys]
  Q --> K
  H --> K
  K --> M[Demo M baseline]
  P[061A to D foundations] --> R[061E to H screens and RTL]
  M --> R
  R --> L[Demo L final audit]
  L --> I[061I sign-off]
  I --> Z[Demo M final rerun]
```

Logical dependencies allow advance planning. The writer assignments below break ties. Identity and guest quotas precede guest writes. Score the mobile and HE/EN journeys on the integrated revision, including AC-19 and the public card regressions.

## Implementation sequence

Each table row is a batch. Each linked spec gets one owner. Use the sequence below as the default integration order. A free lane can advance when all its dependencies have landed and no other writer holds any of its files or services. Cells on the same row may run together. Empty cells are available for **read-only** independent review and test design. When one brief spans services it reserves them all. The order protects the real shared files, even where the logical dependency alone would allow an earlier start.

| Batch | Listing, worker or cross-service owner | Agent-service owner | Web owner |
|---|---|---|---|
| 1 | [Demo A · Shared Wi-Fi](specs/056/A-guest-capacity.md) A1–4. Guest identity, limits and overload. Listing and settings only. | [Demo E · AI reliability](specs/056/E-ai-reliability.md) E1–16. Agent and evaluation only. Include two-turn manual MX-5, exact seats, clarification and retained results. | [061B · Paper tokens](specs/061/B-tokens.md) U1.1–3. Global theme and type. |
| 2 | [Demo F · Public stream](specs/056/F-live-events.md) F1–4. Listing, event log and proxy. Use ADR 015 match fields. | [Demo J1 · Image evidence](specs/056/J1-photo-evidence.md) J1.1–7. Versioned agent review only. | [061C · Primitives](specs/061/C-primitives.md) U2.1–3. Shared controls and accessibility. F retains any web proxy edits. |
| 3 | [Demo B · Google and email](specs/056/B-google.md) B1–4. Identity, return intent, config and web. | — | B owns auth and session. |
| 4 | [059E · Title](specs/059/e-automatic-title.md) E1–4. Registry default, optional per-language override, legacy migration. | — | E owns every display consumer. |
| 5 | [059F · Private intake](specs/059/f-private-drafts.md) F1–5. Listing persistence and contract fixtures only. | — | 061C moved to batch 2. Carry the accepted controls forward. |
| 6 | [Demo J2 · Gallery gate](specs/056/J2-gallery-gate.md) J2.1–4. Listing, worker, owner status, legacy clients and public readers. | — | J2 in parallel. Both seller galleries, bilingual actions, retry, order, cover and mock responses. |
| 7 | [059G · Draft files](specs/059/g-draft-files.md) G1–5. Intake upload and handoff in listing and worker. | — | [061D · Shared components](specs/061/D-shared.md) U3.1–3. Retain the current nav until I cutover. |
| 8 | [Demo D · Guest answers](specs/056/D-guest-questions.md) D1–5. Private preview, confirmed authenticated publication and relay. | — | D owns questions and conversation. |
| 9 | — | — | [056 · Seller wording](specs/056-seller-view-of-forwarded-questions.md) AC1–7. Seller locale on both surfaces. |
| 10 | [057 · Stored translations](specs/057-stored-translations.md) ST-AC-1–10. Only eligible saved human text. No live backfill. | — | 057 owns Translate. |
| 11 | [062G · AC-19](specs/062/G-browse-test.md) isolated test only, no schema changes. | — | [Demo G · Bids](specs/056/G-bid-experience.md) G1–4. One feed, committed prices, recovery and 500 ms pulse. |
| 12 | — | — | [Demo H · Announcements](specs/056/H-new-listings.md) H1–4. Quiet All by default, mute, grouping, safe deferral. |
| 13 | [Demo I · Watch](specs/056/I-preferences.md) I1–6. Find contract and opt-in, one free-text answer, deterministic match. | I owns parser integration. | I owns watch controls. |
| 14 | [059H · Plate and turns](specs/059/h-plate-and-turns.md) H1–5 plus [Demo C](specs/056/C-plate-preview.md) C1–4. One safe public preview and controller. | H owns extraction integration. | H owns home routing and prompts. |
| 15 | — | — | [059I · Seller chat](specs/059/i-seller-chat.md) I1–6 plus [Demo K](specs/056/K-selling.md) K1–5. Camera, files, Later, required gaps, recovery, preview, publish, no Sell tab. |
| 16 | [059J · Independent acceptance](specs/059/j-acceptance.md) J1–10. Both locales, migrations, races, rollback, deletion and actual local HTTP. | — | J owns integrated tests. |
| 17 | [Demo M · Functional baseline](specs/056/M-release-tests.md) run the local matrix before route restyling. Record failures and remaining live gates. | — | No concurrent changes to candidate. |
| 18 | — | — | [061E · Buying](specs/061/E-buying.md) U4.1–5. All buying screens and states. |
| 18a | [062F · Timing repeat](specs/062/F-open-timing.md) on the frozen 061E build. Record feedback misses and duplicate requests. | — | Follow-up fixes stay with 061E. |
| 19 | — | — | [061F · Selling](specs/061/F-selling.md) U5.1–3. Style chat and recovery without a second wizard. |
| 20 | — | — | [061G · Accounts](specs/061/G-account.md) U6.1–3. Auth, lists, bell and 404. |
| 21 | — | — | [061H · Responsive and RTL](specs/061/H-responsive.md) U7.1–3. Accessibility, tokens, widths and laptop fold. |
| 22 | — | — | [Demo L · Final edits](specs/056/L-interface-audit.md) L1–4. Shorten copy, audit all new and changed controls, repeat blocked journeys. |
| 23 | [061I · Independent visual acceptance](specs/061/I-verification.md) U8.1–3. Compare every board and repeat 059J and L. | — | No simultaneous UI edits. |
| 24 | [Demo M · Final rerun](specs/056/M-release-tests.md) M1–10 on the **redesigned** candidate. Repeat after a fix or version cut. | — | [062B · Live gate](specs/062/B-release.md) when authorized. |

### Release checkpoints

- **Tuesday** preserve a known compatible review build and recovery point independently of unfinished work. Verify actual availability when live testing resumes. A late change cannot replace a known working build without passing its gates.
- **Wednesday** run the [15-minute rehearsal](specs/056/rehearsal.md) once in HE and once in EN, leaving up to five minutes for questions. Thirty guests on one address plus host and observer, 200 local listings, zero wrong leaders, private leaks, duplicate publications or lost events. Bid/plate p95 ≤500/300 ms, bid paint ≤1 s, banner ≤2 s, answer ≤8 s, gallery ≤12 s, five documents ≤90 s. M specifies counts, soak, real devices and failures. Live verification remains separate.
- **Schedule risk** is the number of serial web and listing changes. This is the requested scope, not a completion forecast. Report any red gate with the affected journey and recovery option. Only Tomer can cut scope. A paid evaluation, Google setup, real photo validation, deployed checks, staff review and a real venue rehearsal cannot be inferred from CI.

## Other work retained

| Owner and timing | Scope and acceptance |
|---|---|
| [062D · Web preloads](specs/062/D-preload.md) after release verification | Adjacent approved photos, bell's five items, session reuse and exact search restoration. W1–3. |
| [062E · Early description](specs/062/E-description.md) after selling and cost review | Prepare optional prose once per eligible revision. Never delay or replace a title. T1–3. |
| [062I · Release cut](specs/062/I-release-cut.md) when due | v0.8.0 proposed. RC1–3. Freeze writers and rerun M on the actual release revision. |
| [062J · Research triage](specs/062/J-deferred.md) after the demo | Photo sizes, AI streaming, Gmail import and further fleet analytics stay separate from this build. Google login gives no mailbox access. |
| Existing [#198](https://github.com/Tomer232/TurboBid/issues/198) and [#200](https://github.com/Tomer232/TurboBid/issues/200) | Prior follow-ups. Keep drag-and-drop distinct from camera/files. Audit reader findings against later fixes before reopening work. Repeat privacy, VIN, date and citation regressions in E/M. |
| Owner follow-ups from [status](status.md) | Capture 20 human verdicts and report partial answers separately under E14–15. Confirm HE wording under L. Retain the 012 AC-8 connector check, trace cleanup and credential rotation as separately authorized operations. The old Q-1.a limit note is stale. Current 010 has no numeric cap and Q-8 agrees with listing settings. |

## Dispatch and completion rules

The local planning branch is `docs/dec13-dispatch`. Until the docs are on main, supply the packet to each isolated checkout as a read-only reference. Start product work from the accepted code base. Never replace its newer requirements or status with a planning snapshot. For #288 keep the combined 056 and 057 index rows. For #299 keep the dated registry spec, ADR 014 and current data notes once. Retire the old registry ADR 013 name on integration. Leave the shared log local to the coordinator.

1. Give a Builder one linked spec and its parent rules, on a fresh branch from updated main with this planning packet available. One isolated checkout, test database and set of ports. Use separate visible Opus 5.5 medium assignments per Tomer's existing preference when implementation is authorized. No duplicate agent for a task already in review. Demo C and K are tests only. Demo J1/J2 and 059J are different tasks.
2. Each service, proxy, schema, migration chain, generated OpenAPI, locale catalog, shared component and test harness has one writer. During parallel work keep requirement and course-view deltas in the PR notes until that branch has the documentation slot. Apply those edits in the same PR before review. Merge one head at a time, refresh the other bases and regenerate rather than hand-merge contracts. Use a separate changelog fragment per behavior branch. Escalate unplanned overlaps before editing.
3. During implementation test changed code and its direct dependents with local Postgres/pgvector and mocked providers. CI runs the full suite on each PR. Before any deployment run the full suite and, for scoring changes, the [combined offline evaluation](specs/059-home-and-selling.md). All applicable checks must pass. Keep both planned release runs. Report requirement and acceptance IDs, changed paths, base, head, exact test evidence, pass/fail/unverified, rollback and PR. No status edits by Builders. One coordinator records reports in the [shared log](059-progress.md) in sequence and independently reviews each exact head. CI green and reviewed evidence are both required.
4. A downstream prerequisite tested early with fixtures remains pending until the real local integration run. Operational work stays gated by the local-only instruction. No live accounts, AWS operations, sends, uploads, paid batches or GitHub merges are authorized by this list.
