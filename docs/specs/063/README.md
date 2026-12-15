# 063 · Vehicle knowledge for Wednesday, 16 December 2026

Implementation authorized. Base 3a5e6acb includes 061 and 059J J4 via PR #303. Read CLAUDE.md, [ADR 016](../../adr/016-vehicle-knowledge.md), this page, the [field inventory](fields.md) and one assigned brief. The rules here are part of every brief.

## Demo contract

| Buyer | Expected behavior |
|---|---|
| “My wife wants a big family car that's fun.” | Require at least five seats unless overridden. Prefer evidence for family access, larger body styles and performance. Explain which signals matched and what space is unknown. |
| “With a sunroof, up to ₪600k.” | Retain prior criteria, require a positive roof flag and an eligible auction price ≤ ₪600,000. Show only available matches. |
| “Does this Polo GTI have one?” | In standalone Ask use “Does this Polo GTI have a sunroof?” Each question is independent. Use this listing's exact model key and quote the source. A bare pronoun needs clarification. |
| “Dad drives at night, hates parking and tows a trailer.” | Combine lighting and parking signals. Ask for trailer weight and brake type before claiming suitability. |
| “Something cool for my mom.” | Ask one useful question about style, driving or convenience. Never infer age, needs or taste from kinship. |

## Dispatch

Reuse the merged visit state and response components. Freeze the original B066 before implementation. C owns the coordinated 048 and executable expectation change. D verifies it independently.

| Order | Owner and branch | Deliverable | Depends on |
|---|---|---|---|
| Tuesday 15 | [A · Evidence](A-evidence.md) · feat/063a-vehicle-evidence | Versioned vocabulary, exact join and bilingual tested projection | ADR and contract agreement |
| Tuesday 15 | [B · Ask](B-ask.md) · feat/063b-vehicle-ask | Cited equipment answers and terminal outcomes | A |
| Tuesday 15 | [C · Find](C-find.md) · feat/063c-vehicle-find | Compound search, ranking, explanations and refinements | A and B integrated |
| Before A and after C | [D · Verification](D-verification.md) · test/063d-vehicle-journeys | Freeze expected cases first, run combined suite last | Baseline first, final results after C |

One brief per PR. D's baseline is a read-only inventory and frozen test plan before development. Its separate tests land after C. Use one integration owner for shared schemas. Do not implement on the stale laptop tip or overwrite 062 acceptance fixes. Wednesday is for rehearsal and fixes. The Tuesday staff review is separate from Wednesday readiness.

~~~mermaid
flowchart LR
  S[Existing Ministry sync] --> M[Local model_specs]
  M --> A[063A typed evidence]
  L[Live listing and exact variant key] --> A
  A --> B[063B listing facts and quote checks]
  A --> C[063C typed filters and preferences]
  R[Existing approved listing evidence] --> B
  C --> F[Existing results, reasons and notices]
  B --> D[063D journey checks]
  F --> D
~~~

## Shared limits and handoff

- FR trace and success criteria are in each brief. NF-17–20, NF-22–26, bilingual parity, current privacy, authentication, quotas, guardrails and existing stricter limits apply everywhere. Retain current models and tracing. Record stage timing, outcome code, dictionary revision and counts only. Never log raw identities or private text.
- No added AWS resources or paid calls during development. Local PostgreSQL with pgvector, mock external providers, web mock API and sanitized existing fixtures only. No synthetic demo inventory. Preserve the real service paths. Report offline behavior separately from measured model accuracy.
- Targets across all packages are warm local retrieval p95 <300 ms, first visible feedback p95 ≤2 s, complete end-to-end answer p95 ≤5 s. Measurement rules in D. No new per-car model calls, no per-car DB round trips, zero external catalog calls on a request.
- Retain public routes and existing display components. Internal DTO changes must be additive, validated on both ends and covered by contract tests. Regenerate affected OpenAPI snapshots. No redesign, streaming, new sell workflow, photo extraction, global seller-answer indexing, mileage research or automatic publishing. Send a concrete missing UI state to the UI owner with an example payload.
- Builder report per AC with changed file and line, tests, measured timings, unresolved cases, remaining live checks and revert order. Include a changelog fragment for behavior changes. Use the project PR and CI rules. Never claim working production or release readiness from mocks.
- If time slips, report the first failing demo case and options to Tomer. Only he can cut scope. Preserve the last verified build. Do not default unanswered requirements to passing or return a broader result just to fill the screen.
