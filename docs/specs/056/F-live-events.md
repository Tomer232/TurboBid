# 056F · Deliver committed auction and publication events

Read [the brief](README.md) and [delta](requirements.md). Implements LIVE-1–3, NEW-1, B-2–7/9/10/12–14, L-5/6, N-8, NF-6/9–11/14/16/23/26. Course §§4–7, 9.

## Goal and baseline

`auction.py` locks the row, writes the bid and emits an internal event. `publication.py` and evaluation transition listings to public state. The current browser polls every five seconds. A 30-person room needs one ordered public change for each committed bid and first publication. Keep existing notifications and workers independent.

## Interface contract for G and H

Proposed transport is one same-origin Server-Sent Events connection per visible tab, `GET /api/v1/live/events` via `/api/listing/live/events`. Document the stream in OpenAPI and event examples in contract tests. Verify streaming through the production proxy. No credentials or account-specific content in this feed.

| Event | Required safe fields beyond opaque cursor, type, listing_id and committed_at |
|---|---|
| `listing.live` | Publication revision, localized public titles, cover reference, opening price, ends_at, public typed match facts for I |
| `bid.accepted` | Public bid ID, price, minimum_bid, bid_count, ends_at, accepted time, already public display name |
| `auction.closed` | Final public price if any, count, ends_at, public outcome |
| `ready` / `reset` | Current high-water cursor and server_time. No listing payload required. |

- Publish an allowlisted projection only. Never relay raw outbox payloads, full listing objects, owner/user IDs, plate, email, reserve value, document data, preference text, internal URLs or auth tokens.
- Freeze the public match projection with I before implementation. Use nullable canonical body type, make code, model family code, model year, fuel code, gearbox code and integer seats. Use the event's integer opening price in NIS. Derive codes from the same registry mapping as find. Include a projection version. Unknown or unavailable fields remain null. Record all enum values and ID types in the reviewed contract. A future projection version the client cannot read falls back to the unfiltered recent list with an explicit warning, never a guessed match.
- Use [ADR 015](../../adr/015-demo-contracts.md) for the v1 vocabulary. Provide parity fixtures for I from the publication snapshot. The registry maps several factory codes to the same make. For example, Audi codes 19 and 21 must yield a single make key. Check `MX-5`, `MX 5` and `MX5` together, and `3` versus `30` separately, against `listing_filters._model_is` and `sports_cars.compact`. A car with missing canonical data keeps a null field. Never derive these keys from J1 vision output, the seller title or a localized chip.
- Make recovery queries consistent across H and G. An initial recent-list read without a cursor returns the latest page plus the stream high-water cursor. A valid cursor requests only newer publications. Use a separate page token to traverse older entries without moving the live cursor backwards. The listing detail and bid history remain authoritative for price recovery.
- Use the existing Postgres instance. Write a compact public change record in the same transaction as the accepted change. Uniqueness by event type and source bid, first live transition or close. Use a commit-ordered cursor, for example a short serialized counter updated at transaction end. A sequence allocated before competing commits alone can skip an event. Keep database connections free between reads. No unbounded queues or new broker.
- Emit publication exactly once per listing ID after it is publicly retrievable with the accepted gallery. Rechecks, badge improvements, edits, retries, rolled-back transactions, rejected bids, draft, checking, failure and close never announce a new listing. A genuinely relisted car has a new ID.
- First connection starts at a high-water mark without old banners. Provide a bounded public recent-publications read `GET /api/v1/live/publications?since=…` for deliberate recovery, covering the last 30 min with cursor pagination. Return eligible still-live cars newest first. Preserve normal browse ranking. During bootstrap, establish the cursor then refresh the snapshot and reconcile buffered events. Never lose a bid between fetch and subscription.
- Accept `Last-Event-ID` or validated `after` cursor on reconnect, replay retained changes in order, then tail. Retain at least 30 min. On invalid/expired cursor emit reset. Clients refetch canonical data once and resume. Heartbeat at most 15 s apart, detect dead stream by 35 s. No intermediary response buffering or shared cached event data. Keep existing GET snapshots available for fallback.

## Integration corrections on 3707524

1. **Finish a replay even if the last position has no row.** A duplicate write can advance the counter without creating a row. A hard delete can also remove the last event. With high-water and ring floor 2, resume from 0 with just event 1 stored. The current stream emits 1, gives ready at 1 and repeatedly reads an empty page after 1 without advancing. A live connection can lose heartbeats and hammer the database. Complete a fully drained replay through the captured high-water mark, including an empty suffix. Never jump over a page of unsent events or over commits newer than the bound. Fence reads against concurrent pruning so a lost replay produces one reset instead of silently skipping retained history. Keep cursor order, the initial no-replay rule and existing bounded buffering.
2. **Verify progress.** Reproduce the gap with actual Postgres operations for duplicated input and deletion. Check a fresh hub, reconnect, slow reader, an exact multiple of the page size and a later bid. Require a bounded number of reads, ready at the correct position, heartbeat on idle and exactly one later event. Check no cursor regression or busy retry. Exercise a prune across replay pages. Reject trailing newline and overlong cursors consistently with the documented reset behavior on the stream. Preserve page-token validation on the recent list.
3. **Keep watch and search consistent.** Implement the [ADR 015 fuel amendment](../../adr/015-demo-contracts.md#13-december-amendment--match-v1-fuel-parity) in F's producer, schema, examples, parity fixture and test matcher. Regenerate listing OpenAPI. Remove the `find_only` subtraction. Keep search rules unchanged. Test plain, directly registered hybrid and hybrid-drive versions of petrol and diesel, alone, in unions and under exclusions. Preserve the conflicting electric and missing-fact rules. Check both stream and recent responses. No new migration, dependency, work in web or change to bid, seller or outbox behavior.

4. **Close the soak coverage gap.** The 100-bid burst compares every reader with every accepted bid. The soak currently accepts an empty list or any contiguous slice of the accepted IDs, so losing the beginning or end can pass. Establish an initial cursor for all 30 readers before bidding, then stop writes and let each reader drain through the final commit with a bounded wait. Require a nonempty run, all 30 readers, exact per-reader equality to committed IDs in order, no resets, no duplicates, no background exceptions or leftover threads and no checked-out connection after cleanup. Prove a missing first, last or entire reader history fails. Keep the short local/CI duration and the 1,800-second option. Repeat the long soak on the corrected build before release.

### F3 harness correction · 14 December

On `1a34927` the soak stores every reader until shutdown to check for leftover threads. Each closed reader still owns its frames and thread object. The long attempts timed out and a short diagnostic found 1,550 retained readers with 30 server streams. Keep the delivery and timing requirements unchanged.

- Limit the harness to one current reader per tab. On every exit, including an aborted barrier, timeout or exception, close and join that reader. Fail on a surviving thread before forgetting it. Keep only the cursor, ordered bid IDs and small diagnostic counters between connections. Keep the final worker, pool and stream checks.
- A recorded reader error can wake the wait. Require an actual ready frame before joining the start barrier. Fail on any reader error or reset. Keep partial counts on failure, with a sanitized reason per affected tab, so an abort can be distinguished from a gap. No raw payloads in evidence.
- Prove completed readers and their frames are collectible after reconnects. Include deterministic failure controls for a thread that cannot join and a failed start. Preserve the 3 s read timeout, 10 s drain, normal garbage collection, 30 readers, existing load and exact comparison of every history with the ordered accepted IDs. No read retries that mask failures.
- Run the short suite, 100-bid burst and full 1,800 s soak on the corrected commit. Record actual elapsed time, complete histories, reconnects, latency and resource samples. Check that retained reader counts stay bounded. A failed or shortened run leaves F3 open. Diagnose any further stalls before proposing a server change.

### F2 shutdown during pruning · 14 December

Separate from the reader retention fix. In `live_feed.py`, `LiveHub.stop()` sets the stop flag and wakes the idle poller. If the first or periodic prune is still running, the idle branch of `_run()` then clears that wake and waits a full prune interval. On `e3830b2`, stopping during 50 ms of simulated prune work took 0.26, 0.87 and 1.58 seconds with intervals of 0.2, 0.8 and 1.5 seconds. The normal interval is five minutes.

Limit the fix to the hub and its focused tests. Finish any in-flight database work, recheck the stop condition before the idle wait, and never start another poll or prune after shutdown. Preserve normal idle pruning, open-stream wakeups, bounded buffering and replay. Test stop during a held prune with a deterministic barrier, including when the prune fails, plus ordinary idle stop and shutdown while a stream is closing. Require completion promptly after the held operation finishes, independent of the configured interval. Leave all production intervals unchanged. Recheck the live event, replay and session lifespan tests. The long F3 test owns `test_live_load.py` separately.

## Pass tests

1. **F1** With two independent database transactions committing in reverse start order, every subscribed client observes both committed changes. Force rollback and duplicate worker delivery. Zero phantom changes or duplicate logical events. Verify payload allowlists and public retrieval at publication.
2. **F2** Race same-minimum bids, two sequential valid bids and close under server time. Only accepted bids emit. Replaying a cursor yields the missing ordered suffix. Test proxy disconnect, restart, stale cursor, overlapping snapshot, idle tab and slow reader.
3. **F3** 30 clients, one seller and 29 observers, plus 200 listing fixtures locally. At least 100 accepted alternating bids across runs. Commit-to-browser receipt p95 ≤750 ms, every connected observer within 2 s on the test network. Bid API p95 ≤500 ms. 30 min soak with repeated connect/disconnect shows no leaked connections, growing backlog or starved request pool.
4. **F4** Through the deployed proxy verify event framing, heartbeat and one permitted publication/bid with distinct devices. Mocked local evidence alone cannot prove proxy delivery.

Builder owns wakeup mechanism and bounded buffering. No change to increments, auction extension rules, cap, reserve, winner, SNS, model calls or production inventory. Goal is delivery, never a second authority for auction state.
