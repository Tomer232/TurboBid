# 065Q · Family suitability and dimensions

## Goal and requirements

Q-11, Q-12, Q-13, Q-14, DJ-5. ״רכב משפחתי״ should produce credible family choices. Use the existing five-seat default unless the buyer specifies another count. Five seats alone do not establish family suitability. Use available, reliable family body/segment and usable space evidence. Prefer larger dimensions, especially wheelbase, width and length, and supported cargo room, rear-door access and family equipment. Preserve smaller genuinely suitable options. Do not give unknowns invented values, infer child-seat compatibility or conflate exterior size with measured interior room.

## Interfaces and ownership

Provide a pure family suitability and ranking evidence module under services/listing, using existing registry and catalog inputs. Document the usable fields, units, evidence priority and missing-data behavior. Coordinate a callable interface directly with P at start. P owns find.py wiring, contracts and applied family flag. Q owns family-specific evidence, bilingual reasons and removal of routine family_seats boilerplate in guidance. User-entered constraints always win. Bound selection before truncation. Keep ordinary explicit seats searches distinct from family intent.

## Acceptance

Q1. A five-seat city mini without family evidence cannot outrank or masquerade as a suitable family hatch, sedan or crossover solely because it is cheap or has strong badges. Exercise sparse evidence, explicit seat count, compact family, larger family, no results, and year/trim mismatches.
Q2. With equal badges and similar family eligibility, prefer greater supported usable dimensions. Explicit cheapest picks the lowest current price among eligible family cars, including lower badges. No arbitrary brand or listing IDs.
Q3. Hebrew and English searches skip the five-seat interpretation speech and never ask an unnecessary question. Use concise factual match reasons. Ordinary seats-only requests and the student search keep their behavior.

## Out of scope

No new provider or broad ranking changes. Choose defensible evidence thresholds from available data and report coverage limitations.

## Delivery and limits

Implements course spec §§2–5. Read the [shared rules](README.md) including failure handling and budgets. This approved follow-up supersedes conflicting earlier Find behavior for its scope. Support Hebrew RTL and English LTR. Give local feedback within 150 ms. Use at most one existing parser call per Find and zero new paid calls. No new service, infrastructure, events or tables. Preserve authorization, privacy, timeouts and retry paths. Failures never imply success. Test only changed behavior and direct dependents with mocks. The builder owns internal implementation details within these interfaces.
