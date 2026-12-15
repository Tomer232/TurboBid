# 065T · Signed-in search and bid rehearsal

## Goal and requirements

Q-11, Q-11.a, Q-12, Q-14, DJ-5, W-1. Extend the focused 065K rehearsal with an authenticated seller switching to buyer as tomer232. Use an isolated mock identity, no credentials, no production actions and no account-specific code. Verify the complete path in Hebrew and focused English parity. Login must not change eligibility or ranking.

## Interfaces and acceptance

T1. Use existing mock routes and realistic Find response shapes from P and S. Assert first submission opens split view, correct applied chips and counts, compact clean titles, badges and !. Hybrid ≤ ₪60,000 yields only eligible hybrids. 37 total and five shown agree across panels.
T2. Exercise ״רכב המשפחה הזול ביותר״, family dimensions and equal-badge sports order, then ״ועכשיו הכי זול״. Include a cheaper lower-badge car, higher-priced top-badge car, tie, and an eligible winner beyond the old 200 cap. P/Q own backend order tests. Do not claim mocked preordered browser responses prove backend ranking.
T3. Exercise ״תמצא לי רכב קטן שמתאים לחניה בתל אביב עבור סטודנט״ without clarification, visible blue car question without click, then ask for bid with no amount, supply amount and confirm exactly once on the intended other seller. Reject own listing. No real bid. Verify auth session continuity. No duplicate 065K coverage. Document exact dependencies, what passes now and what remains for integrated revision.

## Out of scope

Production writes, new test frameworks, unrelated suites or additional product behavior. Keep tests ready locally until dependencies are integrated. Choose the smallest reliable fixture set.

## Delivery and limits

Implements course spec §§2–5. Read the [shared rules](README.md) including failure handling and budgets. This approved follow-up supersedes conflicting earlier Find behavior for its scope. Support Hebrew RTL and English LTR. Give local feedback within 150 ms. Use at most one existing parser call per Find and zero new paid calls. No new service, infrastructure, events or tables. Preserve authorization, privacy, timeouts and retry paths. Failures never imply success. Test only changed behavior and direct dependents with mocks. The builder owns internal implementation details within these interfaces.
