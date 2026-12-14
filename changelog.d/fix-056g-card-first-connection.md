### Fixed

- Home page cards no longer keep a stale price when the live feed fails before it first connects: the lists are read every 5 s while the stream is down and the tab visible, whether or not it was ever live.
- A bid accepted between the server's render and the feed's first `ready` now reaches the home page's cards: the feed's start reads the page's lists once, sharing a Back's catch-up round instead of adding one.
