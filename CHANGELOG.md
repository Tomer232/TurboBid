# Changelog

Versions follow `v0.MINOR.PATCH`: a new feature bumps MINOR, a fix bumps PATCH.

## Unreleased

Nothing yet.

## v0.1.0 - 2026-12-02

### Added

- Foundation and listing core: accounts and sessions, create and submit a listing, browse, structured errors, OpenAPI contract checked in CI (spec 001, PR #17)
- Worker service: closes auctions on schedule from queue messages (spec 005, PR #20)
- Vehicle registry: loads the Israeli Ministry of Transport open datasets through the data.gov.il API and serves a vehicle card by plate (spec 014, PR #21)
- Bids, reserve price and auction close rules (spec 002, PR #24)
