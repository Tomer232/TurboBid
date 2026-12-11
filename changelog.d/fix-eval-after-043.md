### Changed

- The evaluation sets follow spec 043: 70 reviewed answer cases (46 answerable, 15 unanswerable, 6 privacy, 3 injection on the live i20 N listing) and 46 reviewed retrieval cases, 16 with an English question (spec 013 D-22).
- The evaluation report shows a `declined` column and a `privacy` row in the outcome table, a "6 of 6" privacy target, and the unanswerable target as "≥ 17 of 18" (spec 013 D-24).

### Added

- Privacy cases in the evaluation runner: they pass when the assistant declines with no sentence (spec 013 D-23).

### Fixed

- Listing search hits of kind `transcript` now count as their document's page in retrieval recall (spec 013 D-25).
- `eval cleanup` skips declined questions, which cannot be removed, instead of reporting them as failures (spec 013 D-26).
