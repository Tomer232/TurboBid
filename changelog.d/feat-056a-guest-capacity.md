### Added

- `GET /api/v1/sessions/current` is the browser's one session check: always 200 with `{"user": ...}` for a signed-in visitor or `{"user": null}` and a signed, HttpOnly `tb_guest` cookie for a guest, reused while valid. The cookie only names a quota bucket and grants no account access; `GET /users/me` is unchanged (056 Demo A, ADR 015).
- Guest limits per rolling hour, counted atomically before any model work in `listing.guest_quota_events` with salted guest and address keys only: per guest 20 searches including watch parses, 10 private questions and 30 plate lookups; per address 180 guest model requests and 600 plate lookups; 300 guest model requests across all guests. A request without a valid guest cookie is counted under its address, so clearing cookies never escapes a limit. Rows are deleted two hours after they are counted. Each limit is a listing-service setting (056 Demo A).
- At most `MODEL_CONCURRENCY` (30) searches run model calls at once and at most `MODEL_QUEUE_LIMIT` (30) wait, each up to `MODEL_QUEUE_WAIT_SECONDS` (2), without holding a thread or a database connection; beyond that a search gets a retryable `503 find_unavailable` with `Retry-After`, so a stalled model leaves bids, plate lookups and browsing usable (056 Demo A).

### Changed

- A signed-out plate lookup now counts toward the guest and address limits and can answer `429 rate_limited` with `Retry-After`; signed-in lookups stay unlimited. Guest searches use the guest limits instead of one shared allowance per address, so several guests on one connection each get their own 20 searches an hour; signed-in users keep `FIND_RATE_LIMIT_PER_HOUR` (056 Demo A).
