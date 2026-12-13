### Fixed
- The live auction feed now streams through a local `next start` (`/api/listing/live/events`): the generic rewrite gzipped it and held every frame, so the browser never got `ready` or a heartbeat. Production, where Caddy proxies the API, is unchanged.
