### Fixed

- The F3 soak test waits, within its existing 5 s budget, until no stream is open and no database connection is checked out before it checks for leaks, so a read still finishing after the last stream closed no longer fails it. A connection that never returns still fails it.
