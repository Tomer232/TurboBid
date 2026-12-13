# Live feed client

The browser side of the public change feed (056 Demo F/G, [ADR 015](../../../../docs/adr/015-demo-contracts.md)). G wires the bidding views to it, H the new-listing banner. Nothing here renders.

```mermaid
flowchart LR
  ES[One EventSource per visible tab<br/>/api/listing/live/events] --> F[liveFeed]
  F -->|listing ID| V1[Card / detail / seller view / My bids]
  F -->|PUBLICATIONS| B[New-listing banner]
  V1 --> R[auction-state: apply*]
  HTTP[Listing, bids, own 201] --> R
  R --> P[pulsePrice]
```

| Module | Exports |
|---|---|
| `feed.ts` | `liveFeed()`, `LiveFeed`, `PUBLICATIONS`, `FeedStatus`, `RecoveryReason`, `FeedListener`, timing constants |
| `auction-state.ts` | `liveAuction`, `applyListingSnapshot`, `applyBidHistory`, `applyOwnBid`, `applyFeedEvents`, `pulsePrice`, `LiveAuction`, `AuctionListing` |
| `events.ts` | Event types, `parseFeedEvent`, `parseRecentPublications`, `isMatchFactsV1` |
| `publications.ts` | `getRecentPublications({ since, pageToken, limit })` |

## Feed contract for subscribers

`liveFeed().subscribe(topic, listener)` returns the unsubscribe. Call it from an effect, never during render or on the server. The topic is a listing ID, or `PUBLICATIONS` for `listing.live` of any listing.

- `onEvents(events)`: this topic's events in commit order. A replay after a reconnect arrives as one batch at `ready`, at most 500 events per batch.
- `onRecover(reason)`: read canonical data once. `start` comes once per subscription, when the feed stands at a cursor; a read made then leaves no gap. `reset` means a replay was impossible or a frame was unreadable. `visible` means the tab came back; badges and documents have no events.
- `onStatus(status)`: the current status on subscribe, then each change. Poll every 5 s only while it is `reconnecting`. Stop polling when it returns to `live`.

The connection survives navigation, closes while the tab is hidden, and closes 10 s after the last subscriber leaves. Heartbeats come at most 15 s apart; 35 s of silence reopens from the last cursor. When the browser gives up, for example on a `503 too_many_streams`, the feed retries after 5, 10, 20 and then every 30 s.

## G: one listing

```ts
const [auction, setAuction] = useState(() => liveAuction(initialListing, initialBids));
const auctionRef = useRef(auction); // the latest state, for merges outside render

const merge = useCallback((next: LiveAuction<ListingDetailOut>) => {
  const pulse = pulsePrice(auctionRef.current, next); // before vs after the whole batch
  auctionRef.current = next;
  setAuction(next);
  if (pulse !== null) startPulse(pulse); // retarget a running pulse; never queue one
}, []);

const refresh = useCallback(async () => {
  const [listing, history] = await Promise.all([getListing(id), getBids(id)]);
  merge(applyBidHistory(applyListingSnapshot(auctionRef.current, listing), history.items));
}, [id, merge]);

useEffect(
  () =>
    liveFeed().subscribe(id, {
      onEvents: (events) => merge(applyFeedEvents(auctionRef.current, events)),
      onRecover: () => void refresh(),
      onStatus: setFeedStatus, // poll `refresh` every 5 s while "reconnecting"
    }),
  [id, merge, refresh],
);

// After POST /bids returns 201:
merge(applyOwnBid(auctionRef.current, placed));
```

- Every input can arrive in any order and any number of times. A higher `bid_count` wins price, minimum and end time; `closed` never reopens; history rows merge by bid ID; other listing fields come from the latest read by `server_time`.
- `pulsePrice` is non-null only when a running auction gained a bid. The first load, an unchanged poll, a repeat, a stale replay, a history page or a closure return null.
- `auction.closed` does not carry the winner. Refresh once on it, as `applyFeedEvents` leaves `winner` unchanged.
- Leadership and own-bid state are private. Read them from the authorized account APIs, never from `bidder_display_name`, which two bidders can share.
- A rejected bid changes nothing here. After an uncertain outcome (network error), call `refresh` before allowing another attempt.

## H: new-listing banner

```ts
useEffect(
  () =>
    liveFeed().subscribe(PUBLICATIONS, {
      onEvents: (events) => showBanners(events),
      onRecover: async () => {
        const recent = await getRecentPublications();
        reconcileRecentList(recent.items); // no banner for these: they are not new
      },
    }),
  [],
);
```

- Deduplicate by `listing_id`. A replayed `listing.live` is not new if the list already holds it.
- `isMatchFactsV1(event.match)` is false for a projection version this client cannot read: show the unfiltered recent list with the warning, never a guessed match.
- `next_page_token` walks older entries and never moves the feed's cursor.
