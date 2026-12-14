### Fixed

- Home page cards no longer keep a stale price when the live feed fails before it first connects: the lists are read every 5 s while the stream is down and the tab visible, whether or not it was ever live.
- A bid accepted between the server's render and the feed's first `ready` now reaches the home page's cards: the feed's start reads the page's lists once, sharing a Back's catch-up round instead of adding one.
- A Back or a return to the tab while the live feed is on reads the home page's lists in one round: a car that the catch-up brings on show no longer starts a second round.
