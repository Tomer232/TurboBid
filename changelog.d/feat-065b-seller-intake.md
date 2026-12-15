### Added

- With `SELLER_DRAFTS_ENABLED` on, Sell opens a seller conversation that asks the opening price as soon as a plate is typed, while the registry answers, and saves a signed-in seller's car as a private draft: one request at a time, with operation IDs reused on retry and a stale revision reloaded. A bare number answers only the question asked, kilometres are taken whenever typed and asked once the files settle without a reading, and a reload or a sign-in return carries on with the same car (spec 065B, ADR 017).
