# New-listing announcements

056 Demo H ([spec](../../../../docs/specs/056/H-new-listings.md), [ADR 015](../../../../docs/adr/015-demo-contracts.md)). A visitor anywhere on the site, signed in or not, learns that a car was just published. Public data only: nothing here writes to an account.

```mermaid
flowchart LR
  F[liveFeed PUBLICATIONS] -->|listing.live| P[AnnouncementsProvider]
  R[GET live/publications] -->|start, reset, visible, 5 s poll| P
  P --> S[(tab storage<br/>cursor, seen IDs)]
  P --> C[(page memory<br/>mode, closed IDs, watch, owner)]
  P --> B[NewListingBanner]
  P --> J[JustListedPanel<br/>in the header bell]
  H[useHoldNewListings<br/>useUnsavedChanges<br/>useSuppressNewListing] --> P
  Q[WatchControls<br/>WatchThisSearch] -->|approved TabWatch| P
  Q -->|POST listings/find purpose=watch| A[listing-service]
```

| File | Holds |
|---|---|
| `announcement-state.ts` | The pure state: dedupe by listing ID, grouping, holds, modes, expiry, tab storage |
| `tab-choices.ts` | The banner choices in the page's memory, and whose they are |
| `recent-publications.ts` | One read of the recent list: every page up to the high-water cursor, bounded |
| `AnnouncementsProvider.tsx` | The feed subscription, recent-list reads and polling, account isolation, and the hooks for other flows |
| `useProtectedActivity.ts` | Detects typing and open modal dialogs |
| `NewListingBanner.tsx` | The banner and its polite live region |
| `JustListedPanel.tsx` | The Just listed section of the header bell (065L): the list and the All / Matches only / Mute choice |
| `WatchControls.tsx` | 056I: the one optional question, its preview, refusals and failures, and the active watch's Edit and Clear |
| `WatchThisSearch.tsx`, `WatchReview.tsx` | 056I: a ready search's own watch, previewed; the chips shared by both |
| `ViewListingLink.tsx`, `PublicationSummary.tsx` | The localized link and the car in brief, shared by both |

## Mounting

Wrap the localized shell in `AnnouncementsProvider` (inside the session and intl providers), render `NewListingBanner` once anywhere inside it, and put `NotificationBell` (`components/header`) in the header: its popup holds `JustListedPanel` and opens while the provider's `listOpen` is set. Strings come from the `announcements` catalogue namespace.

`JustListedPanel` mounts `WatchControls` (056I, `watch` namespace) under the mode choice. Before the first watch, picking Matches only opens its question instead of changing the mode; another pick closes it. `WatchThisSearch` sits under a search's guidance in `SearchResults`.

## Reading the recent list

The service answers newest first, 50 a page, with `next_page_token` for older entries and `cursor` always its high-water mark. A read follows the tokens, keeping `since`, to the end and only then takes the first page's cursor, so no older page is skipped. At most four pages: the 200 cars a tab remembers.

| When | Read | Unseen cars |
|---|---|---|
| Feed `start`, `reset` or `visible`; a retry after a failed read | The whole list | History on a tab that never read it, otherwise one summary |
| Every 5 s while the feed is `reconnecting` | Newer than the cursor | A banner; a refused cursor reads the whole list and summarises |
| Another account | The whole list | History |

- Only the newest read applies. An older answer that arrives later is dropped: it may hold a car deleted since.
- A whole-list read removes listed cars it no longer holds (deleted or ended), except cars that arrived after it began, and never moves the cursor back past them.
- A failed whole-list read is retried every 5 s while the tab is visible, also on a healthy stream.
- Cars whose auction ended or that are over 30 minutes old are dropped on arrival and at the moment they expire.

## What the tab keeps, and for whom

| Kept | Where | Survives |
|---|---|---|
| Cursor and the IDs of cars already seen | `sessionStorage`, key `turbobid.announcements.v1`, exactly `{cursor, seen}` | Navigation, remounts and a reload: public progress, so a reload never repeats old news |
| Mode (All, Matches only, Mute), closed cars, 056I's watch (typed criteria and approved chips, never the words), and the account that chose them | Memory, one record per page `document`, never on the server | Navigation, a locale change and a sign-in that remount the provider; not a reload |

- The choices follow one person (ADR 015, 056 Demo I). The same account, or a guest who signs in, keeps them. A sign-out or another account starts on All with nothing closed, and the recent list is read again without a banner.
- Until the session check answers, or while it is unavailable, the tab shows the defaults. Choices from before a remount return only once their owner is confirmed.
- After a reload nothing can prove who chose them, so the tab starts on All with nothing closed and no watch. No user ID, hash, watch or cookie is stored to make that provable.
- Reading storage keeps only the allowed fields and rewrites the entry with them, so an older entry holding a user ID or choices loses them at once. An unreadable entry is removed; blocked storage, even a `sessionStorage` getter that throws, leaves the tab working without a memory of its progress.

## Hooks for other flows

All three are safe without the provider.

- `useHoldNewListings(active)`: banners wait while `active` and come back as one summary. Typing in a text field and an open modal dialog are detected without it; uploads need it.
- `useUnsavedChanges(active)`: View then asks before leaving.
- `useSuppressNewListing(listingId)`: the seller's own success screen raises no public banner for that car.

## Matches only (056I)

`WatchControls` asks "What are you looking for?" once, through `findWatch` (`purpose=watch`, the search allowance), and shows the API's chips before anything changes. `readyWatch` accepts only criteria this client can enforce exactly; anything else is a failure, never a narrower or wider guess. `watchAdmits` (`lib/watch/watch.ts`) judges each first publication by its opening price and match facts in the reducer, with no request: conditions ANDed, a null fact never passes, fuel also matching `also_matches_fuel`. Matches only filters banners only; Just listed still lists every car. A watch asked for by one person is refused once another uses the tab (`person` in the state).
