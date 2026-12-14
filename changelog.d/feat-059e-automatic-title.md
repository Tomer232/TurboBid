### Added

- Every new listing gets its title from the registry: make, commercial model and year, such as "Audi Q3 2024", with no typing and no model call. A personal import or a car the registry barely describes gets a neutral title in each language (059E).
- The draft's preview has a collapsed Edit title, in the seller chat and on the draft page: each language can be edited, cancelled or returned to its automatic title on its own, and restoring one keeps an unsaved edit to the other. A language left untouched shows the newest saved title, even one saved in another session, and is never saved over it. Save sends only real changes, counted as the server counts them; both fields lock while a save is out, and a late answer never lands on a reset chat or another draft. Buyers see the saved title on every page, card, search result, notification and live announcement.

### Changed

- The sell chat and the sell form create a draft without a title, and without waiting for the description: a slow, failed or unavailable description, or a personal import, leaves it empty instead of sending the seller to the form. The form no longer has title fields.
- `POST /api/v1/listings` accepts no title, and both endpoints take `title_overrides` per language; a title sent by an older client keeps the earlier display. Listing responses carry `title_source` per language, and the seller's view `title_automatic` (migration 0037, additive).
- The car page no longer repeats a title above the seller's description when it is already the heading.
