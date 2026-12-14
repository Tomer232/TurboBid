### Added

- Private seller drafts in listing-service (059F): after a signed-in seller chooses Sell this car, `POST /api/v1/sell/drafts` starts or resumes one owner-only draft per car, holding only the values the seller has given, and `GET`, `PATCH` and `DELETE` read, change and remove it. Every change carries the expected revision and an operation ID, so a retried request applies once for 24 hours and a stale tab gets `409 draft_changed`. A retried start returns the draft or listing it first found, as it is now, or `404` once that is deleted; it never picks a replacement. Expired retry records are deleted by the background cleaner, also for owners who never return. A description edit in one language keeps the other language's saved text. Every draft answer is sent `Cache-Control: private, no-store`. Migration 0038 adds the two tables and changes no listing. Starting and changing drafts stays off (`SELLER_DRAFTS_ENABLED=false`) until the draft files and the seller chat use them; saved drafts can always be read and deleted.

### Changed

- The sell form's create route answers `409 draft_exists`, naming the seller's own draft, when that seller already has a private draft of the car, so one car never has two places to continue.
