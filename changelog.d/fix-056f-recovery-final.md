### Fixed

- Searches waiting for a model slot or stalled on the model no longer take request sessions from browsing and bids, so 30 running and 30 waiting searches fit alongside a burst of page loads again (056 Demo A, A3, with Demo F, F3). A search now holds a session only for each database step, and its model calls run in threads of the model gate's own, bounded by the gate, never in the shared worker threads that requests holding a connection need.
