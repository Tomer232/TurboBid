### Added

- Find reads Ministry catalog equipment and specifications as hard groups (any of up to 8 alternatives, all groups required) and as optional groups, applied in SQL before the 200-candidate cap. A car whose catalog value is unknown or stale never meets a group.
- Six reviewed soft signals (family access, larger body, performance, parking, night, highway) rank results without excluding any car, and each one used is disclosed. Performance ranks reviewed performance versions first, then known horsepower.
- The why line quotes the matched catalog values, and the criteria carry stable `catalog:`, `prefer.catalog:` and `prefer.signal.` keys that can be removed one by one.
- Find asks once about towing brakes, a vague style, an opening roof, an equipment reading the words disagree with, or a contradiction. A panoramic roof and child-seat fit are explained as not recorded.

- A typed reply to a Find question continues the question's search, as its choices do, and a refinement opening with also, instead or now (וגם, במקום, עכשיו) refines the search however long it is.

### Changed

- 048 B066 ("something fun to drive would be nice, as long as it's automatic") now ranks automatics by performance and discloses it, instead of reporting an unused enjoyment preference (ADR 016). The search evaluation scores applied, family and unsupported disclosures separately, plus a horsepower tie-break check.
- The find parse cache key includes the parser version and the catalog dictionary revision.
