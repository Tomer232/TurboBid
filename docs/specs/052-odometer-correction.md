# 052 · Current odometer readings and mileage corrections

## Goal and scope

A seller can correct the listing from the mileage review itself. Buyers see the best current reading and how it was established. This amends the mileage portions of specs 019, 022 and 051, course spec §3 and requirements L-1, L-14, L-16, C-7, C-8, C-13, C-22, D-7 and Q-2. Tomer approved the seven-day window and the manual fallback on 12 December 2026.

## Evidence and precedence

1. Use the most recent accepted odometer reading for the correct listing with a usable original capture timestamp. At submission, the capture must be no later than the upload or submission and at most seven days old, inclusive. Compare actual instants where offsets exist. Interpret camera-local dates without an offset in Israel time. Reject invalid, future or ambiguous dates for verification. Never substitute upload, modification, scan or model-inferred dates. An unreadable file or an uncertain reading cannot override a number.
2. Extract only the capture time and offset from the original before transformations. Keep exact timestamps private. Never copy GPS, device identifiers, filenames or raw metadata to public data, logs, prompts or the history ledger. For files already on record without capture data, allow the original to be checked through the existing authorized file path without another upload. If unavailable, fall back to manual entry. Do not bulk reread existing inventory.
3. The current eligible photo is authoritative for the advertised mileage, including differences below the old 1,000 km conflict threshold. The seller can accept that reading in one action. If a seller disputes a current reading, allow correction of the evidence or removal and manual entry. Never silently describe a different typed value as photo-verified. The seller basics segment still needs the matching licence. An old test, invoice or inspection does not verify current mileage.
4. With no eligible photo, allow manual mileage without an upload. Show a legible photo value as an optional shortcut where available. Mark that value seller-reported and explain why a dated photo is needed for verification. A missing capture date alone never creates a seller contradiction. Do not allow a stale open action or prior acknowledgement to keep a corrected typo red.
5. Preserve the registry floor, identity checks and credible historical reversals. A newer higher reading is ordinary driving. Never convert an obsolete typed value into a second historical fact. Equal timestamps with different readings require review. Never pick the highest number to break a tie. Anchor freshness to submission so an auction does not lose verification just because it ages. Validate replacement evidence against its own submission. Do not retroactively rewrite unrelated auctions.

## Interface and consistency

- In English and Hebrew, show the entered km and photo km in the existing seller panel with the capture date or missing-date explanation. Offer a clear choice to use the reading, a numeric correction where permitted, and optional replacement upload. Explain any continued block. Show save progress, retry on failure, refresh stale evidence and reflect the saved reading immediately. No file required to submit a manual correction.
- Use owner-only, revision-checked writes. Reuse the edit and recheck paths or extend the action contract with a typed mileage correction and selected source. Resolve the photo value server-side. Reject foreign, closed, stale, out-of-range or invalid writes. Do not bypass auction edit rules, reset bids or extend the auction. For a live review, allow only the tightly scoped evidence correction with existing re-evaluation and change notification safeguards. Keep other edits closed.
- Keep one effective km value and source across owner detail, buyer page, browse, find eligibility, cards, MCP, Q&A, badges and indexing. Invalidate stale mileage-based answers and projections when corrected. Revision-bound retries are idempotent. Update contracts, types, migrations and translation catalogues as needed. No new model calls for metadata, number selection or correction. No additional paid model batch.

## Acceptance

- At 23,000 entered and 24,250 photographed yesterday, choosing 24,250 and rechecking clears the mismatch without upload or red seller penalty. Confirm buyer and search mileage agree. Cover a 1 km increase too.
- At exactly seven days verify the matched photo. One instant older, missing or invalid metadata, future time, an edited file timestamp or an invoice alone cannot verify current mileage. Confirm manual entry still succeeds above the registry floor.
- Reverse upload order for two dated captures. Retain the newest valid capture. Test stale action replay, deletion, replacement, historical reversal, wrong vehicle, lower-than-registry value, foreign seller, duplicate notifications and privacy. Check pre-existing conflict actions.
- Test keyboard and phone in both locales, including correct number formatting, manual entry and a no-upload correction. Verify public output through a local API and mocked external dependencies.

## Amendment, 13 December 2026

Tomer decided on 13 December 2026 that an odometer photo with no usable original capture timestamp (missing, invalid, ambiguous or in the future) is dated by its upload instant and is eligible as the current photo on that basis. This replaces the sentence in Evidence 1 that an upload date is never substituted, the parts of Evidence 4 that make a missing capture date a reason to stay seller-reported, and the Acceptance line that missing or invalid metadata cannot verify current mileage. A usable capture timestamp still wins over the upload instant. Everything else in 052 holds: the seven-day window is counted from the dating instant, the newest dated photo is the current one, equal instants with different readings need review, the current photo is authoritative for the advertised mileage, and a different typed value opens the existing mileage review and is never silently shown as photo-verified.

## Boundaries

No seller dashboard redesign, historical batch conversion, or assertion that EXIF authenticates a camera. The Builder owns schema mechanics, component structure and local test fixtures.
