### Fixed

- The listing service shuts down at once when it is stopped while the live feed is pruning old events, instead of waiting up to the five-minute prune interval, and starts no further feed read after the stop.
