# 048 · Bilingual vehicle search

Tomer approved the product direction on 12 December 2026. This extends 015, Q-11 to Q-14 and I-11. It covers finding vehicles. Listing Q&A remains separate.

## 1. Goal

The same request in English and Hebrew should find the same eligible auctions. Buyers can see what the system understood, correct it and distinguish exact matches from alternatives.

## 2. Decisions

- **S1 · Vehicle profile.** Classify a listing from registry make, model, trim and specifications when it is evaluated. Keep multiple compatible labels, the supporting facts and the rule version. Refresh when the evidence or rules change. Reclassify existing listings before relying on stored labels. A missing value is unknown. Vehicle identity, age, equipment and seller statements are different kinds of evidence.
- **S2 · Hybrid classification.** Deterministic rules take priority. The model interprets natural language and can propose labels. Only labels backed by a documented rule and supporting evidence can satisfy a requirement. No model calls per car during search. A sports model, performance trim and styling package are distinct. Record the basis for family, city, luxury, economy, safety, reliability and driving enjoyment separately before claiming support for each. A badge alone cannot prove reliability or an accident-free history. Family has its rule: a required family car means at least 5 seats, applied without a question (changed 12 Dec 2026, Tomer: family means at least 5 seats, no question).
- **S3 · Requirements.** Apply all explicit constraints before the candidate limit, ranking and fallback. Alternatives within the same disjunction use OR. Intersect independent constraints. Exclude known disallowed values. Unknown evidence cannot satisfy a hard requirement. Recheck live auction state and price on every request. Display prices as auction prices, with no promise about the final bid.
- **S4 · Preferences.** “Preferably”, “ideally” and “עדיף” affect order only. Explain matches using relevant facts. Never fill unused result slots with unrelated listings. An unsupported preference may be disclosed and ignored. An unsupported requirement needs an explanation and a way to revise the search.
- **S5 · Clarification.** When two plausible interpretations change eligibility, ask one focused question in the request language. Keep prior constraints. Offer explicit choices and allow rewording. Do not run a broad search while waiting. A new search clears pending context. No implicit change of units or currency.
- **S6 · Alternatives.** On zero exact matches, say so first. Separately offer a search relaxing one named constraint, with all others preserved. Require an explicit choice before applying it. Never silently raise a budget or weaken evidence requirements. If no useful alternative exists, invite an edit.
- **S7 · Language.** Interpret mixed Hebrew and English, local abbreviations, spelling variations, currency formatting and RTL. A number with an explicit unit takes priority over shorthand. Show removable constraints in the site language. Keep the same eligibility when a different chip is removed.

## 3. Acceptance examples

| English | Hebrew | Expected behavior |
|---|---|---|
| SUV up to 80K | ג׳יפון עד 80 אלף | SUV and current price at most ₪80,000 |
| Electric 50,000 NIS | חשמלית עד 50,000 ש״ח | Battery electric up to ₪50,000. Exclude plug-in hybrids |
| SUV 100 | ג׳יפון 100 | Ask whether 100 means ₪100,000. Keep SUV |
| SUV up to 100 NIS | ג׳יפון עד 100 שקל | Respect ₪100 literally |
| Sports car up to 300 miles | רכב ספורט עד 300 מייל | Ask odometer or driving range. Preserve sports and the unit |
| Up to 300 miles on the odometer | עד 300 מייל במד המרחק | At most 482 whole km. Do not compare with range |
| Preferably hybrid, automatic under 70K | אוטומטית בפחות מ־70 אלף, עדיף היברידית | Automatic and price below ₪70,000. Hybrid is optional |
| Sports car | מכונית ספורט | Include MX-5, i20 N and Polo GTI when eligible. Exclude styling-only trims |
| Reliable and safe | אמין ובטיחותי | Explain evidence limits or ask for measurable criteria |

## 4. Verification and rollout

Build a human-reviewed set of 100 distinct paired scenarios. Each pair shares expected constraints, preferences, clarification or unsupported outcome and inclusion/exclusion checks. Separate parser accuracy from retrieval and use the same frozen inventory for both languages. Report counts and failures by language, category and stage. Track hard-filter violations separately from missing eligible results. Targets are 100% hard constraint compliance, at least 98% correct extraction and language agreement, and warm p95 under 300 ms. A mocked model run checks integration only. Report measured results separately.

Use the 015 cache for context-free interpretations and card vectors only. Account for every request. Mock external calls in CI. No new paid batch without a cost estimate and approval.

## 5. Implementation boundaries

Keep the 015 API working for existing consumers. Specify the typed fields, clarification state, alternatives, persistence and migration in individual build briefs before changing contracts. Start with the bilingual acceptance cases and evidence audit. Use the results to decide which labels can be supported on the current inventory.
