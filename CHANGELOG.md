# Changelog

Versions follow `v0.MINOR.PATCH`: a new feature bumps MINOR, a fix bumps PATCH.

## Unreleased

### Added

- Photos and documents: upload to a private S3 bucket, photo streaming with cache headers, `photos` on listing responses; submit now needs at least one photo. The outbox relay (`make run-relay`) sends listing-service events to SQS (spec 003)
- agent-service: document chunks, listing cards and per-model statistics embedded with Titan Embed v2, fused vector and full-text retrieval that never crosses listings, and `make reembed` for a model change (spec 004)

## v0.1.0 - 2026-12-02

### Added

- Foundation and listing core: accounts and sessions, create and submit a listing, browse, structured errors, OpenAPI contract checked in CI (spec 001, PR #17)
- Worker service: closes auctions on schedule from queue messages (spec 005, PR #20)
- Vehicle registry: loads the Israeli Ministry of Transport open datasets through the data.gov.il API and serves a vehicle card by plate (spec 014, PR #21)
- Bids, reserve price and auction close rules (spec 002, PR #24)
