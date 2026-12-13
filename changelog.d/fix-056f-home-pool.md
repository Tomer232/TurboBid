### Fixed

- listing-service no longer stalls for 30 s and fails half of a burst of simultaneous page loads: a request now waits for a session on the event loop, and request sessions stay at least the pool size below the worker thread count, so a request holding a connection always gets a thread to finish and return it (056 Demo F, F3).
