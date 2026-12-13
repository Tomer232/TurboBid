### Added

- A seller can delete one of their own listings for good from My listings, after confirming in a dialog. The listing goes with its bids, photos, documents, questions, notifications and every other row tied to it; its files in S3 and its chunks and document text in agent-service are removed after the commit, best effort (`DELETE /api/v1/listings/{listing_id}`, `DELETE /internal/v1/listings/{listing_id}` in agent-service).
