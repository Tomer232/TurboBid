# 059 · Home, buyer chat and selling from a plate

13 December 2026 · [059A–D build and review log](../059-progress.md). Covers Tomer's nine design and flow requests. [Overall next steps](../next-steps.md) · [Design decision and amendments](../adr/013-chat-first-selling.md) · [Wednesday plan](056/README.md)

**Dispatch from [next steps](../next-steps.md).** A and C have merged. Read the row, ADR 013 and [ADR 015](../adr/015-demo-contracts.md). One brief per branch. Numbers below identify scope, not a fresh launch sequence.

## Queue

| Order | Assignment | Request | Main responsibility | Acceptance IDs |
|---|---|---|---|---|
| 1 | [059A · Clean home](059/a-home-reset.md) | 1 | Logo reset, Back, history and late responses | A1–A4 |
| 2 | [059B · Ranked carousel](059/b-ranked-carousel.md) | 2, 4 | Top seven, linked section, public summary and short badge labels | B1–B4 |
| 3 | [059C · Car chat](059/c-car-chat.md) | 3, 7 | Pin selected car, open immediately, toggle both ways | C1–C4 |
| 4 | [059D · Buyer answers](059/d-buyer-answers.md) | 5 | Factual answers, seller-only guidance and correct relay status | D1–D5 |
| 5 | [059E · Automatic title](059/e-automatic-title.md) | 8 | Registry default, manual overrides and legacy compatibility | E1–E4 |
| 6 | [059F · Private drafts](059/f-private-drafts.md) | 9 | Persistent incomplete drafts and ownership | F1–F5 |
| 7 | [059G · Draft files](059/g-draft-files.md) | 9 | Early files, one transactional handoff and publication integrity | G1–G5 |
| 8 | [059H · Plate and turns](059/h-plate-and-turns.md) | 9 | Public lookup, sign-in return, natural input and structured step control | H1–H5 |
| 9 | [059I · Seller chat](059/i-seller-chat.md) | 6, 9 | Complete phone/desktop workflow, recovery, remove redundant Sell tab | I1–I6 |
| 10 | [059J · Acceptance](059/j-acceptance.md) | 1–9 | Independent cross-feature verification, migration and rollback evidence | J1–J10 |

**059G waits for integrated [Demo J1](056/J1-photo-evidence.md) and [Demo J2](056/J2-gallery-gate.md).** No second verifier. 059J is the independent journey test, separate from those tasks.

Tomer authorized A–D in parallel in isolated checkouts. A owns reset and scroll, B owns ranking and hit targets, C owns Ask and the conversation controls, D owns answer content. Reconcile shared files and rerun the combined journeys before accepting integration. Follow dependency order for E–J. Cross-row end-to-end assertions wait for their owning row and must be rerun in 059J. For example, A4 proves existing saved drafts survive and I2 adds the new partial draft.

## One product flow

```mermaid
flowchart TD
    Home[Home] --> Logo[Logo clears active search]
    Home --> Hero[Seven ranked live cars]
    Hero -->|Click listing| Detail[Ordinary car page]
    Hero -->|Ask| Pinned[This car and its chat]
    Detail --> Toggle[Purple toggle]
    Toggle --> Pinned
    Pinned -->|Collapse| Detail
    Home -->|Plate| Card[Public registry preview in chat]
    Card -->|Sell this car| Session[Sign in if needed]
    Session --> Draft[Private saved draft]
    Draft --> Photos[Camera, files or later]
    Photos --> Terms[Mileage, price, reserve and duration]
    Terms --> Evidence[Optional documents]
    Evidence --> Review[Preview with automatic title]
    Review -->|Required item missing| Resume[Save and resume missing step]
    Resume --> Draft
    Review -->|Explicit publish| Checks[Checks in chat]
    Checks -->|Correct and retry| Review
    Checks -->|Live| Detail
```

## Shared contract

- **Baseline** was origin/main `11972d2`. The planning checkout was behind. Before implementation read the current main agreement, requirements, course view, relevant specs and existing tests. Resolve drift against actual source. Use paths relative to the repository root. Carry the docs packet onto the current base before handing it to isolated builders. Never overwrite unrelated work.
- **Scope precedence.** For the nine requested behaviors, 059 and ADR 013 amend older conflicting flow instructions including 021, 024, 026, 046, 049 and 055. Preserve all unaffected requirements. [Demo C](056/C-plate-preview.md) is incorporated by H and [Demo K](056/K-selling.md) by E–I. Do not build them a second time. K's old sequence, compulsory form fallback and AI title dependency are superseded. Demo B supplies Google when present. Demo D supplies the private guest Q&A route. 059C/D own the visible entry and wording. No new guest write permission. Demo G owns bid updates and must preserve pinned chat. Demo L/M own the site-wide audit and audience load verification.
- **Seller identity.** A public lookup does not start a sale. Signing in alone never submits, sends or publishes. Confirming Sell authorizes private autosave. Account changes clear visible private state and invalidate stale responses. The owner can resume an earlier confirmed save. No transcript, file or raw plate in shared URLs, logs, analytics or repository evidence.
- **Contracts.** A single listing ID identifies the selected auction. A private seller draft uses a stable owner-only UUID across conversion. Carry revision and unique operation IDs for retryable mutations. Retry never produces an extra listing, file or event. Use current service prefixes, same-origin web proxy, server authorization and RFC 9457 typed errors. Keep public fields allowlisted. No new service, paid model or dependency by assumption.
- **Design.** Follow current Photo Finish tokens and the agreed Claude design where available. No new theme. HE RTL and EN LTR have equal priority. Use one question at a time, a visible next action and short recovery copy. Keep meaningful facts, evidence limitations and mandatory notices. Preserve existing working behavior while each piece ships. Never enable an interim path that bypasses a check.
- **Local only.** The current main agreement specifies local tests with mocked external services. Use isolated Postgres with pgvector, existing mock web API and mocked Bedrock, storage, email and queues. Leave AWS, live listings and real sign-in accounts untouched. Report any physical-device or live-provider test separately as unverified until actually observed.

## Documentation to land with each behavior change

In the implementing PR, apply the relevant requirement IDs and acceptance rules in the linked brief to the current `docs/requirements.md`. Integrate these compact replacements into the matching sections of `docs/spec.md`, conserving the four-page limit. Preserve newer unrelated text. Each row owns its delta once.

| PR | Course-view wording |
|---|---|
| A | §3. The logo returns to live auctions with filters cleared. Back preserves the buyer's exploration. |
| B | §3. The seven highest-ranked live cars rotate. Each feature opens the car and summarizes actual evidence. |
| C | §3. Ask opens a conversation pinned to that car. The chat control toggles views without losing input. |
| D | §§3, 8. Buyers see evidence and its limits. Seller guidance stays private. |
| E | §§3, 6, 8. Registry facts supply the default title. Sellers may edit it. A generated description is optional. |
| F | §§3, 6. After explicit seller confirmation, a private draft saves incomplete terms before an auction exists. |
| G | §§4, 6. Gallery review may start early. Private attachments transfer once. Only explicit submission starts listing and document checks. |
| H | §§3, 8. A typed plate opens a public vehicle preview. Validated answers advance the conversation one step at a time. |
| I | §3. Sellers add or defer files, review, submit and follow checks in chat. Required gaps keep the draft private. |
| J | §9. Test navigation, selected-car isolation, bilingual draft resumption, upload failures and exactly-once submission. |

## How to finish a row

1. Start from updated main on `feat/059a-home-reset` or the corresponding letter and slug. Reproduce the baseline or add a failing test for the requested difference first. Make only scoped changes. Add acceptance IDs to tests. Update contrary expectations explicitly and explain why. Never remove unrelated assertions.
2. Run focused tests, then applicable CI checks. Use the current `.github/workflows/ci.yml` as authority if commands change. From the root use `uv sync --locked`, `uv run ruff check .`, `uv run ruff format --check .`. With the isolated test database run `uv run pytest -q libs/common/tests services/listing/tests`, `uv run pytest -q services/agent/tests` and `uv run pytest -q services/worker/tests` as applicable. Regenerate changed service contracts using repository tooling and verify with `uv run python -m listing.openapi --check` or `uv run python -m agent.openapi --check`. Include evaluation tests when changing prompts.
3. In `web/` run `npm ci`, `npm run lint`, `npm run typecheck`, `npm run check:catalogues`, `npm run check:styles`, `npm test`, `npm run build` and `npm run e2e` with the repository mock setup. On Windows use `npm.cmd` where needed. Verify the affected browser journeys at 320, 390, 1199, 1200 and 1366 px in both languages. Include keyboard, touch, reduced motion and failed requests. No console errors or overflow.
4. Include the current branch-specific `changelog.d/` fragment for behavior changes and affected OpenAPI snapshots, migration and rollback notes. No secrets, real plates, uploaded documents or generated demo vehicles in Git. No shared status edits by task agents.
5. Return one PR with a table of requirement, acceptance ID, exact test or manual evidence, observed result, file/line, revision and pass/fail/unverified. State remaining dependencies, migration compatibility and rollback. No silent skips. A linked later integration check is explicitly pending until its row runs. The Architect reviews and merges after CI. The Builder never self-merges or starts the next row unasked.

## Copyable assignment

> Implement only 059[letter] from `docs/specs/059-home-and-selling.md`. Read CLAUDE.md, the shared contract, ADR 013 and the row's linked brief. Check prerequisites on current main. Own the implementation, migration, contracts, tests, documentation and PR for that row. Use local mocks and isolated Postgres. Prove every applicable acceptance ID. Report blockers and any unverified result. No live operations, unrelated scope changes or self-merge.
