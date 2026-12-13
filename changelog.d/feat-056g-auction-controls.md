### Added

- The car page's auction bar says where the signed-in buyer stands, from their own bids only: "You have the highest bid" or "Outbid · Next bid ₪…". Place bid is off for the leader, while the auction is closing and once the next minimum is above the ₪5,000,000 limit, with the reason in words (056 Demo G, B-6, B-13).
- Each newly accepted price grows briefly in green and settles in 500 ms, without moving anything around it; with reduced motion it turns green without moving. Screen readers hear the new high bid politely.
- The bar says when it is reconnecting to the live updates, and that the figures may be out of date after two failed refreshes.
- A bid whose answer never arrived blocks the form while the auction and the buyer's bids are read again. The form reopens for a fresh, confirmed amount only if the bid did not go through; if the reads fail it waits for Check again. It never sends the bid again by itself.

### Changed

- A minimum that rises past the amount being confirmed closes the confirmation with "Outbid · Next bid ₪…" and a one-tap review of the new minimum, which still needs Confirm. A typed amount is kept through live updates, closing the panel and a lost connection.
- "Your bid is the highest" no longer stays on screen after someone else bids.
