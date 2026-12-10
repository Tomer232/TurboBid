### Changed

- A user may ask 30 questions an hour on one listing, up from 10, and at most 100 an hour across all listings; a question over either limit gets `429 rate_limited` with the longer `Retry-After` and a detail naming the limit. Both numbers are listing-service settings, `QUESTIONS_PER_LISTING_PER_HOUR` and `QUESTIONS_PER_USER_PER_HOUR` (spec 008 QA-2, AC-8; spec 033 AC-5).
