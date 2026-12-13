# 056C · See my car before signing in

**Implementation owner** [059H](../059/h-plate-and-turns.md). Use these tests as additional coverage. The typed plate opens the preview in chat. The explicit Sell action starts or resumes private intake via 059F. Do not add a second lookup journey.

Read [the brief](README.md) and [delta](requirements.md). Implements PLATE-1–3, G-5/7–9, L-2/3/13/16/18/19, Q-16–19, W-3/10–13, NF-5/15/24/26. Course §§2–5, 8–9.

## Current behavior and goal

The local registry route already accepts public lookups. Spec 055 fixed bare plate entry inside selling. Spec 024 still gates the guest sell flow. Add an explicit guest lookup before the protected seller journey. Inspect `registry_routes.py`, `registry.py`, `schemas.py`, `web/src/components/home`, `chat` and `sell-chat`.

## Change and interfaces

1. Give the ordinary home page a visible secondary action “Look up my car” / “בדיקת הרכב שלי”. Open one numeric field and submit control. A bare 7–8 digit plate with spaces or hyphens from home opens the same preview. Preserve explicit search context and budget expressions. Never reinterpret bid amounts, mileage, in-listing questions or later sell turns as a new preview.
2. Normalize as L-2, use `GET /api/v1/registry/plates/{plate}` only, cancel/ignore stale replies. No AI or internet registry call. Enforce a public response allowlist on the server. Inspect actual serialized output for all variants. Keep full VIN, identifiers of people, draft existence, seller identity and private history out of guest responses, analytics, logs and share links. Keep internal matching data server-side. Use A's quota.
3. Show make, model, year and trim first. Show available colour, fuel, mileage at last test with date, test validity and owner count. Expand for supported technical details, ownership types, recall information and registry date. Clearly distinguish unknown, never tested and stale data. No fabricated car photo. For personal imports show available facts without inventing specs. For invalid, missing, inactive, cancelled and unsupported plates show one specific reason and a way to correct the plate.
4. Offer **Sell this car** and **Look up another**. A guest who leaves creates nothing. Selling invokes B, rechecks the plate on return and passes it once to `POST /api/v1/sell/turns`. Existing account owners resume their draft, failed check or live listing. Other-seller conflicts and seller limits retain their current error codes. Do not reserve a plate on preview. Keep protected photo reading and the signed seller form as fallbacks.

## Acceptance tests

- **C1** From a fresh QR visit enter valid seven and eight digit plates including hyphens, spaces and pasted input in both locales. Assert one normalized lookup per submission, zero paid calls, zero draft rows, correct safe facts. A second lookup wins if the first finishes late.
- **C2** Cover all six G-8 outcomes, bad length, letters, stale snapshot, missing annual test, no ownership history, quota and network recovery. No “0 km” substitution. No Sell for non-listable outcomes.
- **C3** Sign in via each method, cancel, retry, change language and resume. No retyping, duplicate creation or data carried to another account. Race another seller to submission. Enforce L-13/18/19 server-side.
- **C4** On a phone a first-time tester reaches car details with one entry and one submission after opening lookup. p95 server ≤300 ms, visible card ≤1 s on the test network. Verify keyboard, RTL digits, Back and 320 px width.

Builder owns layout under the current design system. No new registration dataset, identity claim, valuation, anonymous file upload or saved anonymous seller draft.
