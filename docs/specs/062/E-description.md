# 062E · Prepare optional seller text early

Listing and web owner after 059E–I. Course §§3, 8. L-1/15/17, Q-16–20, NF-17–20. Follow the [queue](../../next-steps.md). Local mocks only until live work resumes.

## Goal

Use existing POST /api/v1/listings/text only for an authenticated confirmed seller with a validated plate and current mileage. Generate the optional description independently. Never let generated title text override 059E.

## Interfaces and boundaries

Use at most one automatic attempt per distinct eligible input revision, coalescing chat, recovery and preview. Cancel or ignore stale results after vehicle, mileage, locale, manual edit, account or draft changes. No guest call, new model, silent retry or required wait. Evaluate projected call impact before enabling additional live work.

## Acceptance

T1 Zero calls before both values, one for a stable revision and no extra attempt on preview. T2 Editing, skipping, failed generation, unsupported import and delayed result never block saving or publish. T3 Verify manual bilingual values survive and no stale generated text reappears. Measure counts with stubs. Leave live activation pending cost review.

The owner chooses evidence format and fixture organization. Escalate any change to scope, cost or service contracts.
