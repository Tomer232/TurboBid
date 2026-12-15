# 016 · Shared vehicle evidence for search and listing Q&A

Adopted for implementation on 15 December 2026 for the Wednesday 16 December demo. [Dispatch and acceptance](../specs/063/README.md).

## Context

014 retains extra catalog columns. 030 and 032 expose selected attributes. 048 and 050 separate filters, preferences and unknowns. Q-12 fixes the filter set and 048 B066 ignores driving enjoyment. A roof flag can exist without reaching either buyer flow. Giving the model all registry rows would add cost without fixing eligibility.

## Decision and requirements delta

Amend Q-12 to allow the versioned, finite set of predicates in 063A–C alongside existing typed filters. All hard constraints apply before the candidate limit. Evidence-backed preferences precede the existing similarity/trust blend. Keep Q-11 and Q-11.a. No model writes SQL or assigns per-car scores. Preserve W-1 and Q-16 routing.

Extend F-2 and Q-2 with buyer-safe, attributed model-spec facts selected by the full G-9 key. Q-3, Q-4, Q-6, Q-13–15, ADR 010 and the applicable guest and seller rules stand. An explicit catalog negative describes standard equipment only. Omitted facts cannot prove absence. Technical metadata stays out of public projections. All 95 names have definitions and a handling policy. The catalog alone cannot verify an individual vehicle.

Amend 048 S2/S4 and 050.2 for disclosed soft evidence only. B066 changes from ignored to a disclosed preference. B076 still asks what would qualify as a requirement. Preserve unsupported claims about reliability, safety, accident history and costs. Do not silently relax explicit requirements. No buyer profiling from age, gender or relationship.

Use the current local catalog join with a typed projection shared by both consumers. No second vector index, generated profiles, extra model, online registry fetch, new infrastructure or independent refresh worker. Revisit materialization only if measurement justifies it.

## Adoption

Base 3a5e6acb includes 061. Preserve any subsequent 062 question changes. C updates B066 and its executable expectation together after D records the baseline. No change to release authority. Roll back consumers before removing shared contracts. Preserve old optional-field reads and existing stored citations.
