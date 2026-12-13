# 056K · From car preview to a live listing

**Implementation owners** [059E–I](../059-home-and-selling.md). Use this file for additional device and recovery checks. The 059 sequence and copy take precedence. Do not dispatch a second seller wizard.

Read [the brief](README.md), [delta](requirements.md), [C](C-plate-preview.md) and [J2](J2-gallery-gate.md). Implements SELL-1–4, PHOTO-5, Q-16–20, L-1–9/11/13–20, D-1/2, C-20, W-3/4/9–13, NF-2/8/12/28. Course §§3, 5, 8–9.

## Goal and baseline

Existing chat and form support plate, mileage, prices, duration, bilingual draft, gallery, documents and checks. The deployed plate-first fix avoids depending on the model for bare plates. `web/src/components/sell-chat`, `sell`, `seller` and `disclosure` are the main surfaces. Use the existing product and one draft throughout.

## Required experience

1. **Confirm the car.** Carry forward C's registry card. Make correction easy before draft creation. Show one current action and compact progress. Keep the preview visible on desktop and collapsible on mobile.
2. **Save privately.** After explicit Sell and authentication, create or resume the private draft. Provide Finish later and My listings recovery from the first step. A draft never appears publicly.
3. **Add photos.** Offer Camera, Files and Later. Show a large cover, per-file progress and review status. Auto-orient and resize gallery copies. Support iPhone HEIC/HEIF through a tested JPEG conversion path, with a localized export fallback on failure. Apply dependency rules. Keep the 5 MiB final limit and eight-image ceiling. Use 059G before conversion and J2 afterwards. Preserve every accepted file on individual failure.
4. **Set the auction.** Accept a combined answer or ask one question at a time. Distinguish last-test mileage from today's entry. Keep the reserve private. Use the registry title from 059E and offer editing in preview only. Missing generated prose never blocks saving.
5. **Add evidence.** Distinguish required exterior from optional licence, dashboard and garage paperwork. Label what each improves, with missing evidence and seller-only corrections under 051/052. Allow progress without optional evidence, retaining honest badge limitations. Documents use the existing type, size and count policy. Keep originals out of the public gallery.
6. **Review and submit.** Render the buyer-facing summary with cover, title, mileage, starting price, duration and clear draft status. Show reserve only in a separate seller section. A single explicit submission enters checking. Show genuine status, no invented progress. Explain the next action for failure. Allow leaving and returning through My listings. On success show **View auction** and an ordinary shareable URL. Do not unexpectedly navigate a seller away from other work.

## Pass tests

- **K1** Complete chat in HE/EN. Plate → real card → confirmed private save → photos → one combined values turn → optional evidence → preview → submit → live. Verify recovery of an existing form session separately. One listing ID. First-time phone tester completes the path in ≤3 min of active work with prepared files and no coaching. Show selection/processing feedback in ≤200 ms.
- **K2** No photos, save, reload, sign in again and resume. No duplicate draft. Test already live, failed check, three-listing limit, duplicate plate by another seller, below-registry reading, hidden reserve below starting price and invalid duration. Preserve valid inputs.
- **K3** Real iPhone photo, rotated JPEG, Android image, mixed multiple selection, large source, corrupt file, wrong car, keyboard interruption and camera denied. Show correct orientation and specific per-file recovery. Replace one and verify final public cover/order after reload.
- **K4** AI writing unavailable, upload interrupted, double tap, language switch, network loss while submitting and delayed checks. Reconcile status before retry. One submit event, one public listing and one H announcement. Verify seller-only data absent in a separate guest session.
- **K5** Rehearse one photo only and a complete five-document path. Record submission-to-live p95 ≤90 s on representative timed runs, separately from active work and gallery wait. Verify both badge reasons against actual evidence. Never promise a particular badge colour.

Builder owns responsive layout within existing components. No new wizard route, forced docs, synthetic evidence, approval bypass or model calls for decorative content.
