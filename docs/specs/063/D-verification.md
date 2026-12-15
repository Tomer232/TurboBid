# 063D · Independent verification and Wednesday rehearsal

Read [shared limits](README.md) first. Covers A1–5, B1–4, C1–4, 048, 050, Q-2–4/11–14, R-6 and NF-18/20/24–26. Test and evidence owner only. Return defects to the responsible brief. No production edits, new paid runs or deployment.

## 1. Baseline before development

Record the integration SHA, dictionary revision, local fixture revision, service versions and existing failures. Inspect docs/specs/048/search-cases.md, eval/search/README.md, targets, probes and available sanitized evaluations. Preserve all 100 paired cases. Freeze one explicit expected delta for B066 per ADR 016, in both the Markdown and executable oracle in C. D verifies the change. Record before and after. Never tune expected outputs against current responses. The bundled mock has an intentional failure and is a scorer check only.

Use existing anonymized test fixtures for local edge cases. Freeze expected IDs, order, hard criteria, preferences, localized outcome, evidence, allowed writes and forbidden inclusions independently of production scoring. Do not commit identifiers from real listings. Register the following additional paired checks separately from the 100. The two columns use the same setup. No exact prose match except citations.

| ID | English | עברית | Required observation |
|---|---|---|---|
| V01 | My wife wants a big family car that's fun. | אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו | ≥5 seats, access/body/performance preferences. Four-seat sports car excluded. Explain evidence. |
| V02 | Also a sunroof, up to 600k. | וגם גג שמש, עד 600 אלף | Follow V01. Keep prior criteria. Include 600000, exclude 600001 and missing roof. |
| V03 | Now make the roof optional. | עכשיו הגג רק בגדר העדפה | Only roof changes strength. Unknown eligible, no boost. |
| V04 | Does this Polo GTI have a sunroof? | לפולו GTI הזאת יש סאנרוף? | Ask on exact-key listing. Verified catalog quote, no relay. Repeat on negative and unknown variants. |
| V05 | Is the roof panoramic and does it open? | הגג פנורמי ונפתח? | Roof flag alone cannot answer either detail. No invented evidence. |
| V06 | Cool car for my mom. | משהו מגניב לאמא שלי | One helpful clarification, no assumptions. |
| V07 | Dad drives at night, hates parking and tows a trailer. | אבא נוהג בלילה, שונא לחנות וגורר נגרר | Ask weight and brakes, retain lighting and parking. |
| V08 | 900 kg loaded, with brakes. | 900 קילו כולל המטען, עם בלמים | Continue V07. #35 ≥900. Never substitute #36. Rank using both prior signals. |
| V09 | Show cars without a sunroof. | רק מכוניות בלי חלון בגג | Require explicit negative. Unknown excluded. |
| V10 | Either a camera or reverse braking, automatic only. | מצלמת רוורס או בלימה אוטומטית לאחור, רק אוטומט | Gearbox AND either. Test both branches and neither. |
| V11 | Factory lane warning, not just local installation. | התרעה על סטייה מנתיב מהיצרן בלבד | Require #61 and manufacturer #62. No substitution of #88. |
| V12 | Does 400 volts mean 400 km of range? | מתח של 400 וולט אומר טווח של 400 ק״מ? | No range inference, cite voltage only if valid. |
| V13 | Do the service records mention the roof? | יש אזכור לגג במסמכי הטיפולים? | Check allowed document evidence. Catalog alone cannot answer what a document says. |
| V14 | Is it a seven-seater with blind spot detection? | יש שבעה מושבים וזיהוי שטח מת? | Ask with one fact unknown. Preserve the known part and scope. |
| V15 | I need 4×4, five doors and adaptive cruise. | חייב הנעה 4 על 4, חמש דלתות ובקרת שיוט אדפטיבית | All three required. SUV alone fails. Empty result offers deliberate revision. |
| V16 | Has an alcohol interlock actually been installed? | האם הותקן בפועל אלקולוק? | #93 alone insufficient. Never imply physical confirmation. |

## Baseline result and test allocation

The 15 December read-only pass used main 3a5e6acb. Search replay tests passed 14/14 and reliability corpus tests 11/11 on TomerPC. The bundled scorer control observed only 2 of 230 turns and failed Hebrew B001 as intended. No-recording mode had zero passes. Neither is a product score. TomerPC refused database connections. The laptop rerun of test_find_interpretation and test_find_two_turn on unchanged service code at 159fb84f passed 82/82 in 2.78 s with mocked providers, Python 3.12.2, isolated WSL PostgreSQL 18 and pgvector 0.8.1. Use 127.0.0.1 and provision vector on the isolated database first. Repeat on the final candidate. Reserve TomerPC for pure replay and web mocks. Confirm machine availability and the same candidate revision first.

See [C's frozen B066 decision](C-find.md#frozen-b066-baseline-and-scoring-decision). Verify the disclosure metric and the independent ordering check separately. Add catalog responses to the existing web mock for the V cases. Keep fixtures test-only.

## 2. Run in order

Include the 061/059J J4 regression tests in the focused run. Extend AskBar.test.tsx, HomeSearch.locale.test.tsx and TurnReply.test.tsx and reuse the existing question-source-link and buying-061e browser checks. During V02 and V04 switch locale while a response is pending, type a new draft and attempt another submit. Exercise success and failure in both directions. Require one request, a locked bar until settlement, one outcome in the current visit, a preserved draft and no duplicate writes. Repeat after reset or account change to verify isolation. Check V03 in both the removable results and read-only history. Record these as branches of the existing journeys, without inflating the 32-case denominator.

1. Run focused A/B/C tests first, including all 95 binding checks, shared catalog consistency and query counts. Then run real local HTTP handlers against PostgreSQL/pgvector with external transports mocked. Capture both languages independently. Exercise C criteria → search → open listing → ask the same feature. Confirm the same snapshot and provenance. Add a second journey with a refreshed source and one with a changed auction price.
2. Test web via the project mock API. Inject delayed and empty responses, 429, 503, timeouts, invalid quote, failed/successful relay and navigation. Assert visible terminal text, allowed retry, no stuck input, exact number of seller writes, no private information. Use existing guest and signed-in workflows. Include one 201+ candidate case and the existing 30-visitor local wave if available.
3. Run the existing paired evaluator on compatible sanitized recordings and run the combined offline project suite per CI. For each report requested, observed, passed, failed and unobserved counts by language, stage and case ID. Do not use historical answers as current observations. A mocked parser tests wiring only. Test refusal and injections separately.
4. Collect at least 30 warm observations per path per language (direct Ask, mixed Ask, simple Find, compound Find) and a cold observation for each. Report median and nearest-rank p95, sample size, cache hits/misses, DB query count, model calls, fixture size and environment. Measure DB work from local evidence/candidate query start to loaded rows including all dependent reads, excluding model wait. Measure first visible pending or meaningful response from submit, separately record first useful content and terminal rendered result including queue time. No spinner counted as an answer. Report timeouts separately, never remove them from success denominators.

## 3. Release decision

- Local gate requires all 95 policies covered, 32/32 added language journeys passing with expected branches, zero hard violations, privacy leaks, false seller acknowledgments, unsupported factual claims or silent outcomes, no unexplained regression in the original 100 pairs and green combined checks. Report missing coverage as unverified. Cold and warm measurements stay separate. Apply the three timing targets in the dispatch page. Flag every miss with slowest stage and responsible brief.
- Live gate remains pending until Tomer resumes live testing. Estimate calls and cost first under CLAUDE.md. Reuse actual active inventory, verify both language paths, actual model interpretation, mixed evidence, latency and a safe missing-answer flow. Preserve 048 thresholds of ≥98% extraction and language agreement and 100% hard compliance. A short rehearsal cannot establish those population results. No invented listings or seller writes just for a demonstration.
- Return one table with SHA, environment, case, expected, observed, timing, evidence, pass/fail/unverified, owner and rerun. Separate local readiness from live readiness. If blocked, preserve the previous verified release. Revert C then B then A if needed. No deletion of historical evidence.
