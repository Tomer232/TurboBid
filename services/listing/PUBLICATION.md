# Disclosure publication (051d)

The listing service defaults to `DISCLOSURE_PUBLICATION=legacy`. Both shadow and live
require an explicit `HISTORY_ORIGIN`. Use `presentation` for the demo database. It neither
publishes nor imports retained vehicle events. Use `genuine` only for a separate genuine
inventory, with a stable secret `HISTORY_KEY_V1` of at least 32 characters. Changing the key
breaks the link to existing identities. Pre-upgrade cars have no trusted origin. The
upgrade does not assign one or retrospectively retain their events.

## Release sequence

1. Pause writes, scheduled checks, the outbox relay and consumers. Preserve the database
   and queue. Keep the last compatible code and its settings available together.
2. With the release environment loaded, run `uv run alembic -c services/agent/alembic.ini upgrade head`
   (agent 0005) and `uv run alembic -c services/listing/alembic.ini upgrade head`
   (listing 0032). The shadow rebuild reads the new odometer columns. The migration
   preserves existing files and leaves their capture times unknown.
3. With the same listing database, session secret and history configuration, set
   `DISCLOSURE_PUBLICATION=shadow` and run `uv run python -m listing.publication_upgrade`.
   Compare the reported live and evaluated counts, and review the number of rows that
   moved. Repeating the command without changing the inputs is safe. It creates no
   notification, embedding or document-read job. The previous badges and order remain
   readable. A failed run rolls back the transaction.
4. Check the owner and buyer flows and both languages with the matching web contract.
   Keep the legacy reader until the release owner accepts the checks. Start the compatible
   agent and worker code before allowing events from the new listing service. Set
   `DISCLOSURE_PUBLICATION=live` and `SELLER_REVIEW_BEFORE_PUBLISH=true` together for
   listing processes. Restart the listing service, then resume consumers, relay and writes.
   A checking listing with a conflict always requires review in live mode.
5. Leave pending `listing.badge_actions_changed` events in place. The new worker compares
   their integer revision with the last publication and the current form revision.
   An intervening dismissal does not invalidate pending work. The rebuild already incorporates
   confirmed answers, so an older delivery is harmless. The same handler refreshes cards
   on `listing.evaluation_changed`. The agent rejects late card writes. Until the existing
   indexing pipeline catches up, find uses current trust order for a stale candidate set.
   The rebuild does not order a separate model batch. Normal indexing may use embeddings.

## Rollback

Pause writes, relay and consumers. Switch the reader and order together by setting
`DISCLOSURE_PUBLICATION=legacy`, restore the prior seller-review setting, and restart
the compatible listing code. Keep the migrated database, audit records and retained facts.
Do not downgrade Alembic. The legacy reader uses the legacy badge rows and rank maintained
by the same evaluation transaction. Versioned search cards are excluded from legacy
similarity by the compatible agent.

Drain in-flight Q&A requests before switching readers. Keep the compatible listing
reader on rollback too. It filters stored badge sentences against the active answer
context, leaving unrelated sentences intact. Untagged historical badge sentences
are legacy-only. Older binaries cannot apply this filter. Keep Q&A traffic paused
if automatic code rollback restores such a binary.

Code-only rollback cannot restore settings, reverse published events or make an older
worker understand new event types. If reverting binaries, keep consumers and relay paused
until a compatible worker is available for pending action, history and evaluation events.
Do not purge the queue. Before enabling live again, repeat the shadow rebuild while
writers are paused so any evidence changed under the old reader is included.
