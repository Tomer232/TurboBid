# 065R · Keep and explain the notice mark

## Goal and requirements

W-1, C-16, Q-14. Preserve the existing compact ! when a badge has a notice. It is informational and by itself never excludes or demotes a car. Do not replace it with a permanent label or convert it to a red flag.

## Interfaces and acceptance

R1. Keep card navigation, touch targets and accessible notice name. With verified notice detail available, expose a short localized explanation to hover, keyboard and touch. If the compact API supplies only has_notice, retain the indicator and use the existing linked detail explanation. Do not infer a reason or fetch details per card.
R2. Test the true and false states, a commercial origin notice (מקור מסחרי) and a different reason. Missing history alone does not trigger a fabricated warning. Retain existing detail explanations. Confirm a lower-priced result can still win.

## Out of scope

No change in badge logic, API contract, rank or card dimensions. Deliver with O to avoid duplicate CI. Prefer existing controls.

## Delivery and limits

Implements course spec §§2–5. Read the [shared rules](README.md) including failure handling and budgets. This approved follow-up supersedes conflicting earlier Find behavior for its scope. Support Hebrew RTL and English LTR. Give local feedback within 150 ms. Use at most one existing parser call per Find and zero new paid calls. No new service, infrastructure, events or tables. Preserve authorization, privacy, timeouts and retry paths. Failures never imply success. Test only changed behavior and direct dependents with mocks. The builder owns internal implementation details within these interfaces.
