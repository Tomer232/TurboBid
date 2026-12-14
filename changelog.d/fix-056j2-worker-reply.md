### Fixed

- A gallery review that fails (provider outage or a reply that contradicts the request) now answers the worker with `photo_review_unavailable` and the affected photo IDs in its first reply, on both the review delivery and the listing check, instead of `photo_review_pending` until the next read.
