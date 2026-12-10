### Changed

- Changelog entries are fragment files in `changelog.d/`, checked in CI and folded into `CHANGELOG.md` at a release by `scripts/changelog.py release`, so parallel PRs no longer clash on `CHANGELOG.md`.
- CI runs Playwright in three shards and the listing pytest suite in two, skips the test jobs on PRs that change only documentation, and no longer cancels runs on `main`.
