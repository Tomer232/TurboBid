# Changelog

Versions follow `v0.MINOR.PATCH`: a new feature bumps MINOR, a fix bumps PATCH.

## Unreleased

### Added

- Photos and documents: upload to a private S3 bucket, photo streaming with cache headers, `photos` on listing responses; submit now needs at least one photo. The outbox relay (`make run-relay`) sends listing-service events to SQS (spec 003)
- Facts and badges: submit copies the registry card and the seller's mileage as facts; internal routes store a document's reading and evaluate a listing into the Identity, History and Condition badges with reasons, coverage, nudges, the trust rank and the listing card text; listings show badges, the mileage label, the registry data date and their read documents' verified facts; `web/messages` holds the badge labels in Hebrew and English (spec 006a)

## v0.1.0 - 2026-12-02

### Added

- Foundation and listing core: accounts and sessions, create and submit a listing, browse, structured errors, OpenAPI contract checked in CI (spec 001, PR #17)
- Worker service: closes auctions on schedule from queue messages (spec 005, PR #20)
- Vehicle registry: loads the Israeli Ministry of Transport open datasets through the data.gov.il API and serves a vehicle card by plate (spec 014, PR #21)
- Bids, reserve price and auction close rules (spec 002, PR #24)
