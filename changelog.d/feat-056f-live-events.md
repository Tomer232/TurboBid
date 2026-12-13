### Added

- A public live feed of committed changes (056 Demo F): `GET /api/v1/live/events` streams each accepted bid, first publication and auction close as Server-Sent Events, in commit order, with replay from a cursor for at least 30 minutes, a reset for a cursor that can no longer be replayed and a heartbeat at most 15 seconds apart. Events carry public fields only, and each first publication includes the version 1 match facts for watches.
- `GET /api/v1/live/publications` lists first publications from the last 30 minutes whose car is still live, newest first, with the stream's current cursor, a `since` cursor and older pages.

### Changed

- The reverse proxy passes the live feed to the browser frame by frame.
