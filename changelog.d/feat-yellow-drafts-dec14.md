### Added

- Private files for seller drafts (059G), behind `SELLER_DRAFTS_ENABLED`: `POST /api/v1/sell/drafts/{id}/files` adds one gallery photo, odometer photo or document per request with the draft's expected revision and an operation ID, and `GET` and `DELETE /api/v1/sell/drafts/{id}/files/{file_id}` read and remove one, owner-only and never cached. The listing's limits apply: 8 JPEG or PNG photos of 5 MB, 10 evidence files of 10 MB, a PDF of at most 20 pages, no duplicate evidence. A retried upload returns the same file, or 404 once it is deleted. The draft snapshot lists the files with their order and status, and `PATCH` takes `gallery_order` to reorder the gallery and pick the cover.
- Gallery review for drafts: with `GALLERY_REVIEW_ENABLED` on, draft photos are reviewed while the seller carries on, under the draft's ID and the same revision rules as a listing's gallery, with `POST /api/v1/sell/drafts/{id}/files/review-retry` after a failure.
- `POST /api/v1/sell/drafts/{id}/complete` makes a draft with its required terms an ordinary private listing draft under the same ID. It checks the registry reading, mileage, custom end, ownership, another seller's open listing and the listing limit again, and keeps the title choices and description in both languages. Files move to the listing under the same IDs and objects with their receipt and capture times; an accepted, unchanged gallery is published to the listing with no second review. Nothing is checked or published until the seller submits. A retry returns the same listing; another request gets `409 draft_converted` naming it.
- Migration 0040 adds `seller_draft_files`, `seller_draft_galleries`, `seller_draft_file_cleanup` and `seller_draft_operations.file_id`. Its downgrade refuses while a draft file or an owed cleanup exists.

### Changed

- Objects of deleted draft files and drafts are deleted after the commit, and kept on a durable list until storage confirms it; the background cleaner retries them and never deletes an object a file, photo or document row still names.
- Deleting a listing that came from a draft also removes the draft's pointer to it.
