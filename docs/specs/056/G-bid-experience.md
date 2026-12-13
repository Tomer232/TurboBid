# 056G · Bidding that everyone can follow

Read [the brief](README.md), [delta](requirements.md) and [F](F-live-events.md). Implements LIVE-2–5, AUTH-2, B-1–10/12–15, U-5/6, W-1/2/6, NF-9–11/14/16. Course §§3, 5, 9.

## Goal and baseline

`web/src/components/auction/useLiveListing.ts` refreshes listing and history every five seconds and immediately applies the submitting browser's accepted response. `BidForm.tsx` and spec 044 already provide amount confirmation. Use the normal auction on desktop and phone. The seller can project it as-is.

## Change

- **B3 handoff** · The initial sign-in return stores the minimum shown to a guest. When a guest edits the amount, keep that exact amount through the shared return mechanism instead. Exercise both providers in both languages with the minimum changing while signed out. Show the latest minimum, require fresh confirmation and never transfer a bid to another account.

- Own the shared web subscription consumed by H. One connection across navigation per visible tab. Fan out by listing ID. Reconcile initial snapshot, own 201, replay, history reads, delayed polls and close events by bid ID, count and terminal status. Never allow an older response to move a price backwards, reopen an auction or erase a newer bid. No optimistic price before acceptance.
- Update current price, opening-versus-bid label, bid count, history, minimum, countdown and relevant leading/outbid state. Reflect changes on visible cards, featured listing, My bids, seller view and detail without reordering under a finger. Refresh private state through existing authorized API only. Never derive leadership from a nonunique display name. Keep price answers in chat as time-stamped snapshots.
- Each newly accepted price briefly uses a legible green accent and scales to about 106% then returns to normal in **500 ms**. Use a transform, no layout shift. Pulse on the first bid even when equal to opening. During a burst retarget the latest price, preserve every history row and prevent flashing. No pulse on load, unchanged poll, duplicate, rejected bid, stale replay or history restoration. For reduced motion use a static highlight. Announce the latest amount politely with a concise text change cue.
- Keep the first minimum at start and later minimum at current + ₪500. Disable bidding for seller, current leader, closed auction and when minimum exceeds the existing ₪5,000,000 cap. If a valid huge bid arrives, show the true amount and exhausted state. Never reset a real auction for the demo.
- Preserve a manually typed amount. If the minimum changes during confirmation invalidate a stale amount and show “Outbid · Next bid ₪…” with a one-tap way to review the new minimum. A fresh explicit confirmation is always required. Block double-taps. On an uncertain request outcome resync account/history before allowing another attempt. Never silently resubmit after reconnect or login.
- If the stream fails, mark reconnecting and poll canonical listing and bids at the existing five-second interval while visible. Retain recovery for badges and documents that have no stream event. On visibility return refresh immediately, catch up, then stop redundant fallback. Show stale state after two failed refreshes. Use server time through closure.

## Pass tests

1. **G1** Three isolated browsers, seller watching and two bidders alternating. All show the same price, history, count and next minimum without refresh, including own-response echo in either order. p95 commit-to-paint ≤1 s, max 2 s in the healthy 30-client test. Animation ends within 500 ±50 ms in fake-timer tests. Zero layout shift.
2. **G2** Same minimum confirmed concurrently produces exactly one success and one recoverable conflict. Repeat with a higher valid amount, canceled dialog, auth return, double-click, lost 201, leading user, seller, negative/fractional input, cap and server deadline. Verify no silent rebid.
3. **G3** Drop stream, miss three bids, reconnect twice and process an older HTTP response last. Latest state wins, every accepted bid appears once, no replay animation storm. Fallback reflects a bid within 6 s on a healthy HTTP path. Test closed auction after sleeping the phone.
4. **G4** HE/EN, 320 px phone through 1366×768 shared laptop, zoom and reduced motion. Full amount legible, minimum reachable with keyboard, no price clipping or focus theft. Zero model calls.

### G3a · Restored inventory

The [J2 journey](../059/j-acceptance.md) at `ee92c5c` reproduced a stale home snapshot. While the buyer asks about car seven, a seller deletes car three. Back restores the correct conversation target but can still show the deleted listing. Reconcile restored ranked and visible inventory against the existing public reads. Reuse current data when available, coalesce refreshes and ignore late responses. Never issue a detail request per card, replay a model search or add a new event type for this fix.

Extend the journey in HE and EN. After reconciliation, verify the deleted ID is absent from the carousel and live rows, the next eligible car fills the gap and the surviving seventh car remains selected at its new rank for the existing return interval. If the selected car itself was removed, keep Ask from targeting a replacement during a held press. Preserve scroll, search and drafts. A known deletion must survive a stale response or failed refresh. Check restored navigation and visibility return, including the disconnected path. Required before Demo M R0.

Builder owns rendering and shared hook internals. No bespoke projector route, bid bot, automatic bidding, artificial activity or pricing-rule changes.
