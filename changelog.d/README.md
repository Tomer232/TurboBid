# Changelog fragments

A PR that changes behaviour adds one file here, named after its branch with `/` as `-` (for example `fix-bid-minimum.md`), instead of editing `CHANGELOG.md`, so parallel PRs never clash.
The file holds `### Added`, `### Changed` or `### Fixed` headings, each followed by `- ` bullet lines, as in `CHANGELOG.md`.
CI checks the files with `python scripts/changelog.py check`. A release runs `python scripts/changelog.py release vX.Y.Z`, which folds them into `CHANGELOG.md` and deletes them.
