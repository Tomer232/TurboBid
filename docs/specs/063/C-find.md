# 063C · Interpret once, filter exactly and explain the fit

After A and B. [Shared limits](README.md) and ADR 016 apply. Implements Q-11/11.a/12/14/16, I-10, W-1, 015, 048 S1–7, 049, 050.2 and 058. Own Find across both services and compatibility tests for existing clients. No new UI controls or Ask changes.

## 1. Freeze the wire contract first

- Keep POST /listings/find and /internal/v1/find/filters. Leave FindFilters keys intact. Extend matching internal FindConstraints and FindPreferences with optional catalog groups. Each group contains 1–8 alternatives (OR). Different groups are AND for requirements. At most 16 groups total. Each alternative has an allowlisted A key, operator and typed value. B uses boolean equality, T uses canonical equality or exclusion, N uses inclusive integer bounds or equality. Source-installation predicates include the paired positive feature. Unsupported combinations, unsafe keys, type mismatches, excess groups or contradictions require clarification, never dropped hard conditions. R/I cannot qualify.
- Add optional soft signal IDs family_access, larger_body, performance, parking, night, highway to preferences only. Finite enums, deduplicated. Existing typed keys stay authoritative for year, price, body, seats, horsepower, powertrain, sports etc. Reject conflicting duplicate representations. Keep unknown optional fields absent for old requests. Synchronize validators, generated contracts and parser cache version with dictionary revision.
- Model output retains literal comparison, unit and value until find_interpretation applies existing conversions. Example “sunroof up to 600k” → max_price 600000 and required catalog.halon_bagg_ind eq true. “Prefer a reversing camera or rear auto braking” → one preference OR group using existing safety keys. Never send free-form SQL or arbitrary JSON paths. Preserve stock watch refusal for unsupported watch criteria and route selling before Find.

## 2. Interpret the words

Use the existing single parser call with the compact bilingual field vocabulary and approved signal definitions. Keep existing fast paths only when they consume the whole request. Recognize literal equipment and negation deterministically as a cross-check. Do not use a keyword match to turn a negation, alternative, question or preference into a requirement. On disagreement about a required condition ask once. No second parsing call. Keep mandatory terms, preferences, unsupported terms and user-approved changes distinct.

| User meaning | Interpretation | Evidence used for a soft point |
|---|---|---|
| Family / משפחתית | Existing five-seat rule unless a count is given. Plain family alone adds no preference. For family access or “big family car” add family_access. | Four or more doors. Count does not establish child-seat fit. |
| Big / מרווח | Add larger_body for a soft description. Ask for an actual dimension if mandatory. | SUV, MPV or station wagon under 048. Report body type, never promise room. |
| Fun to drive / כיף לנהוג | Soft performance for conversational requests. Explicit “must be fun” → clarify. Explicit sports or hot hatch → existing hard rule. | Reviewed 048 performance variant. Within equal preference totals with performance requested, use known positive hp descending before existing blend. Explain hp as a proxy only. |
| Hates parking / קשה לי לחנות | parking | Reverse camera or automatic reverse braking. No claim about dimensions. |
| Night driving / נסיעות בלילה | night | Automatic high beams or automatic forward lighting. Name the actual feature. |
| Long highway trips / נסיעות ארוכות | highway | Adaptive cruise or active lane keeping. No guarantee of comfort. |
| Tows / גורר | Ask for missing brake type and loaded weight together. Retain other requests. | Once known require the correct 35 or 36 minimum in kg. Never substitute the other capacity. |
| Cool / מגניב alone | Ask style, equipment or driving feel. | No demographic inference. |
| Economy, reliability, safest, three child seats, panoramic roof | Preserve 048 evidence limits. Ask for measurable criteria or explain missing evidence. | No invented proxy for a hard condition. |

Signals are composable. Any permitted catalog trait can also be requested directly without a named signal. “I need a reverse camera” must require that exact feature. “No sunroof” needs explicit false. “Sunroof optional” never excludes. A named alternative may be satisfied by either branch. Unknown cannot satisfy a negative. Keep a volunteered budget on clarification.

## 3. Execute and explain

1. In listing find, criteria, registry, guidance and why paths, apply current availability and price plus all hard groups, including sports checks, before MAX_CANDIDATES. Use A's guarded SQL projection in one set operation. No model per row. Only eligible live listings proceed.
2. Score one point per satisfied distinct explicit preference group or signal. Count overlapping identical evidence once, explicit preference first, then table order. A missing signal earns zero and never excludes. Preserve native preference weights for unchanged queries. Use preference order when selecting the 200 candidates and again after the existing blend. Apply the performance tie-break only when requested. Then retain existing blend, end time and stable listing ID. Fallback must preserve every hard condition.
3. Return existing criteria, notices, clarification, why, results and more. Label inferred interpretations in the question language. Show concrete matched values and disclose important limits. Example “Five seats, five doors and 207 hp. Boot space isn’t listed.” Only use values actually retrieved. Do not call the vehicle fun, safe or a good purchase as a fact. Never imply final sale price.
4. Preserve groups and their strength through criterion removal, clarification, “also”, “instead”, “show all” and locale switch via existing conversation contracts. Revalidate against live data every search. Cache interpretations only under existing privacy and version rules. If the client cannot round-trip a condition, fix its existing serialization within this brief. Empty results offer an explicit revision. Provider failure retains existing localized retryable response without broadened matches.

## Frozen B066 baseline and scoring decision

At 3a5e6acb the target was `B066 gearbox=automatic ; enjoyment=yes ; notice:enjoyment` and the probe was `B066 gearbox=automatic sports=no ; gearbox=manual`. The English and Hebrew expectation was “Keep all automatics eligible, disclose unavailable preference, no sports gate.” Keep the original prompts. Change the expected interpretation, targets and probes in the same PR as listing tests/find_replies.json B066.1, test_find_guidance and the agent test_find_interpretation PAIRS entry.

Use `B066 gearbox=automatic ; sports=yes ; notice:performance` in the independent evaluator. Here sports=yes means a reviewed performance preference only. Test automatics with yes, no and unknown performance evidence as eligible, and manuals including performance variants as ineligible. Preserve B072, B076 and E16-fun.

Record the new notice as an applied preference disclosure. Do not count it as unsupported. Retain legacy recording support and distinguish the family interpretation from an ignored preference in both per-turn and aggregate reporting. Report the denominator for each, including zero where applicable. Test ordering independently with equal-preference eligible cars of different horsepower, unknown power and reversed trust order. A deliberately swapped pair must fail. If a recording lacks horsepower evidence, report that tie-break unverified. Never infer a pass from the notice.

## Acceptance

061 and 059J J4 integration. Use the existing HomeSearch visit and active-view state for typed searches, choices, restoration and removal. Preserve the in-flight lock and any new draft on language changes. Deliver success or failure to the current bar exactly once. A failed typed search restores the submitted text only if the user has not replaced it. Respect home-logo reset and account isolation. Keep the existing sell-intent handoff.

- C1. EN/HE “big family car that's fun” and an unseen compound request produce the disclosed criteria and correct ranking. A four-seat sports car loses eligibility. A five-seat non-sports car stays eligible. Update both the 048 B066 row and the matching executable evaluation expectation and probes under ADR 016. Preserve the original in the baseline report. Include HomeSearch.sell-locale.test.tsx to check a sell handoff survives locale remounts and that stale sell responses after reset cannot replace a new search. B072 and B076 retain their boundaries.
- C2. Roof + ₪600k inclusive, strict “under”, negative, OR, optional, camera vs automatic braking, 4×4 and braked towing. Include unknowns, styling-only trims and eligible rows beyond position 200. Validate all results and more against an independent expected set.
- C3. Test mixed Hebrew/English spelling, clarification with budget retained, no matches, ignored unsupported preference, active price change, expired listing, cache change, invalid field, malformed output, timeout, watch and sell. No wrong-language or stale answer.
- C4. Warm p95 and model limits per D. No added invocation for explanations. Show actual matched reasons and captured criteria to the separate UI owner.
- C5. Give each independently removable criterion a unique, stable key, independent of localized text and distinct from native filter keys. Keep an OR group together. Verify the same meaning in SearchResults' removable FilterChips and TurnReply's read-only UnderstoodChips. Reuse AgentAnswer and SearchGuidance for notices and choices. Restore a historical clarification after a locale switch, retain the correct prior search and recheck live inventory. Removing the roof group must preserve budget, family and other preferences. Earlier turns remain unchanged.
