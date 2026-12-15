# 065O · Clean buyer cards and match explanations

## Goal and requirements

W-1, C-16, Q-11, Q-14, DJ-5. Show vehicle names, level, car findings and useful match facts in normal marketplace language. Remove synthetic demo stage text from cards, hero, buyer search results, compact badges, spoken card labels, and their match reasons in both languages. Apply equally to existing listings. 065L owns title presentation, so reuse that change when merged. No global string stripping, rewrites of user text or database edits. Preserve badge level, severity, evidence and detail disclosure. Never claim missing documents are verified. Do not change badge rank.

## Interfaces

Use existing badge and listing response data. In listing Find reasons replace simulated-disclosure boilerplate with a factual vehicle match reason when available. Fewer truthful facts are fine. No duplicate filler, no invented evidence. Coordinate with P on find_why.py if necessary. R covers the existing notice indicator in this PR.

## Acceptance

O1. Run Hebrew and English cases for S0 through S3, a normal listing, no history and a real finding. A sample Tucson card shows its clean title, seller level, actual car finding and factual match evidence with no demo or synthetic suffix in visual or spoken card copy.
O2. Search response reasons and rendered results do not leak internal simulation language. Preserve legitimate words in seller content. Badge colors, document status, original source data, detail-page evidence, accessibility and order remain intact.

## Out of scope

No seed migration, title regex duplication, filtering changes, feature redesign or edits to price logic. Choose the narrowest safe rendering and reason paths.

## Delivery and limits

Implements course spec §§2–5. Read the [shared rules](README.md) including failure handling and budgets. This approved follow-up supersedes conflicting earlier Find behavior for its scope. Support Hebrew RTL and English LTR. Give local feedback within 150 ms. Use at most one existing parser call per Find and zero new paid calls. No new service, infrastructure, events or tables. Preserve authorization, privacy, timeouts and retry paths. Failures never imply success. Test only changed behavior and direct dependents with mocks. The builder owns internal implementation details within these interfaces.
