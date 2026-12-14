### Added

- Gallery review (056 J2), off by default behind `GALLERY_REVIEW_ENABLED`: with it on, new listing photos stay private to the seller until the photo check accepts them, and a live listing keeps its last accepted gallery until a new one is accepted.
- One debounced review per gallery revision through the worker (`listing.gallery_review_requested`), with a plate-mismatch veto, reference checks, retry (`POST /api/v1/listings/{id}/photos/review-retry`) and reorder (`PUT /api/v1/listings/{id}/photos/order`).
- Owner detail and the upload response carry `gallery_review` (per-photo status, reason and action) when the review is on.

### Changed

- Submitting, a listing check and the live transition refuse a gallery that is not accepted, with `photo_review_pending`, `photo_review_unavailable`, `photo_replacement_required` or `photo_reference_required` and the photo IDs.
- The colour check reuses the paint read during the gallery review when its evidence is unchanged.
