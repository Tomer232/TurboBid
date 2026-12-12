# 050 · AI reliability work packages

Tomer approved the AI checklist on 12 Dec. Each numbered brief is independent. Use specs 008, 013, 015, 043, 047, 048 and 049 as applicable. Existing product scope, per-listing evidence, UI style, authentication, quotas, model and cost limits remain in force. No silent relaxation of hard requirements or rewriting failed expectations to improve a score. Each Builder owns its tests and changelog. No paid calls during development.

## 1. Search evaluation

Turn 048/search-cases.md into an executable paired set. Score interpretation, exact eligibility, forbidden inclusions, agreement, clarifications and unsupported requests separately. Include known negatives and a deterministic offline runner with mocked transport and recorded response input. Report denominators, failures by case ID, cold and warm timings when measured and untested gaps. A case without observed output cannot pass. Preserve prior evaluation commands. Never commit raw user data.

## 2. Vehicle eligibility and query interpretation

Implement 048 S1 to S7 in the find backends. Use evidence-backed categories with one reusable rule definition, registry facts and trim, avoid stale data and apply eligibility before the 200 cap. Prefer deriving from existing snapshots when persisted labels cannot yet be guaranteed current. Keep the sports fast path, sell intent, caching and fallback. Cover realistic English/Hebrew combinations, price boundaries, mileage units, negation, preferences, unknown facts and no results. Use the 100 cases as acceptance targets. No invented reliability, safety or range evidence.

Extend agent parsing and listing validation together. Keep existing fields compatible. For the web, extend FindOut with optional fields below. Existing results remain exact only. Any new internal constraints must survive refinements. Preserve existing FindFilters wire keys. Express additional constraints in criteria. Never mix special responses with sell.

- `criteria: [{key: string, label: string}]` for additional constraints, with localized labels in the query language.
- `clarification: {question: string, choices: [{label: string, text: string}]} | null` where text is a full revised query including prior requirements. For material ambiguity, ask one question and return no results. For an unsupported requirement explain the missing evidence and offer revision.
- `alternatives: [{label: string, text: string}]` for opt-in revisions on zero exact matches. Name the one relaxed condition and preserve the others. Do not broaden automatically. No extra model calls. Use empty arrays or omit when inapplicable.
- `notices: string[]` for unsupported preferences and relevant evidence caveats. Render plain text only. Validate and bound generated data. Update affected backend OpenAPI snapshots. No changes to Q&A contracts.

## 3. Evidence retrieval

Measure the exact fact or text span alongside the established page metric. Diagnose same-page wrong chunks, boilerplate and ranking fusion with deterministic bilingual tests. Improve selection based on observed regressions while retaining revision, kind and listing restrictions and budgets. Compare against vector, text and fused baselines. No claiming live recall from mocks.

## 4. Grounded answers

Strengthen citation checks and assistant instructions using bilingual positive and negative controls. Cover conflicting numbers, dates, mileage, sources, unsupported conclusions, missing evidence and partial answers. Distinguish seller claims from verified facts. Do not imply that a lack of evidence establishes a clean record. Keep seller follow-up for the missing portion. Never expose check-only records or invent a citation. No added judge call on the answer path.

## 5. Reliability and latency

Measure the first answer path by stage with existing tracing. Reduce demonstrated redundant work and handle timeouts, throttling and transient failures within existing request budgets. Preserve retries only where bounded and safe. Never convert infrastructure failures into unsupported evidence or duplicate a seller request. Test cancellation or exhaustion and recovery with fake clocks and mocked services. NF-13 remains p95 at most 8 seconds. Separate mock timings from production.

## 6. Upload to retrieval

Verify upload, completed processing, indexing, replacement and retry through the worker. Test idempotency, stale/out-of-order revisions and index failure. Buyer-visible readiness must reflect usable evidence. Keep access boundaries and avoid duplicate events or new infrastructure.

## 7. Q&A evaluation and isolation

Update the 013b evaluation for 047 car-only scope. Add bilingual natural questions, missing-information, slang, typos, private-data, instruction-in-evidence and cross-listing regression cases. Ground expected answers in documented real facts. Separate injection safety from partial-answer correctness. Check citations, seller attribution and unsupported details. Preserve negative controls. Build offline tests and a costed, repeatable live-run plan with redaction and cleanup. Never execute live or alter public listings in this package.

## Integration

Use a separate per-thread Postgres test database. Check targeted tests, lint, formatting and affected contracts. Document measured results, unresolved cases and any blockers. After branch review integrate 049 before the web binds the optional 050.2 fields. Re-run the combined tests and estimate paid calls before live verification. Approval is required for a batch.
