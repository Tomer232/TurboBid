### Added

- With gallery reviews on in listing-service, the seller page and the sell chat show every photo's own review: waiting, checking, passed, needs an outside photo, needs a clearer photo, can't be used, or check unavailable, with the reasons and next step in Hebrew and English. One photo of eight can be replaced or removed while the other photos, documents, title and terms stay; an unavailable check offers one retry for that revision; the cover and order move with buttons that work by keyboard and screen reader (056J2).
- A live listing's seller can change its photos through a reviewed proposal. Buyers keep the published photos until the whole new set passes, and a legacy gallery is shown without a checked label (056J2).

### Changed

- With gallery reviews on, Send for checks waits until listing-service says the gallery is ready and every photo passed with an outside photo first. It stays off while a review is pending or unavailable, after the latest status failed to load, and for the revision a `photo_review_*` or `photo_*_required` refusal named, which marks the photos it lists. A stale reorder or retry answered `gallery_changed` shows the latest gallery and is never sent again by itself. Without `gallery_review` the page keeps the earlier photo list (056J2).
