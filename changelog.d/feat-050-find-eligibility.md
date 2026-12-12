### Added

- Find me a car reads more than the F-1 filters: price floors, odometer limits in km or miles, model year and seat ceilings, horsepower, several makes, named models and trims, excluded makes, models, fuels and body types, battery electric and hybrid subtypes, the sports categories and "no sports cars". Each is applied before the 200-candidate cap, and a car whose record lacks the value never matches (spec 050.2, 048 S1 to S3).
- Agent-service reports each number as worded and converts it itself: "under ₪45,500" is at most ₪45,499, "up to 300 miles" at most 482 km, and a price in dollars or euro is never converted.
- `POST /api/v1/listings/find` may return `criteria` (the further conditions, preferences included, in the request's language), `clarification` (one question with full revised requests, and no results, when a number is ambiguous or a requirement cannot be checked), `alternatives` (opt-in searches that each drop one named condition when nothing matches; a budget is never relaxed) and `notices` (ignored wishes and evidence caveats). Each is left out when empty (048 S4 to S7).
- Preferences ("preferably hybrid", "עדיף יד ראשונה") only move proven matches up the order, ahead of card similarity.

### Changed

- An electric fuel filter keeps battery electric cars only: a record that also names a hybrid or plug-in drive is left out. A spec sheet seat count of zero is unknown.
