# New-listing announcements

056 Demo H ([spec](../../../../docs/specs/056/H-new-listings.md), [ADR 015](../../../../docs/adr/015-demo-contracts.md)). A visitor anywhere on the site, signed in or not, learns that a car was just published. Public data only: nothing here writes to an account.

```mermaid
flowchart LR
  F[liveFeed PUBLICATIONS] -->|listing.live| P[AnnouncementsProvider]
  R[GET live/publications] -->|start, reset, visible, 5 s poll| P
  P --> S[(announcement-state<br/>tab storage: cursor, mode, IDs)]
  P --> B[NewListingBanner]
  P --> J[JustListedMenu]
  H[useHoldNewListings<br/>useUnsavedChanges<br/>useSuppressNewListing] --> P
  W[I: ListingWatch] --> P
```

| File | Holds |
|---|---|
| `announcement-state.ts` | The pure state: dedupe by listing ID, grouping, holds, modes, expiry, tab storage |
| `recent-publications.ts` | One read of the recent list: every page up to the high-water cursor, bounded |
| `AnnouncementsProvider.tsx` | The feed subscription, recent-list reads and polling, account isolation, and the hooks for other flows |
| `useProtectedActivity.ts` | Detects typing and open modal dialogs |
| `NewListingBanner.tsx` | The banner and its polite live region |
| `JustListedMenu.tsx` | The pull-open list and the All / Matches only / Mute choice |
| `ViewListingLink.tsx`, `PublicationSummary.tsx` | The localized link and the car in brief, shared by both |

## Mounting

Wrap the localized shell in `AnnouncementsProvider` (inside the session and intl providers), render `NewListingBanner` once anywhere inside it, and put `JustListedMenu` in the header. Strings come from the `announcements` catalogue namespace.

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
- Tab storage also records whose choices it holds, so a remount after a sign-in that left the app does not hand one person's mode or closed cars to the next.

## Hooks for other flows

All three are safe without the provider.

- `useHoldNewListings(active)`: banners wait while `active` and come back as one summary. Typing in a text field and an open modal dialog are detected without it; uploads need it.
- `useUnsavedChanges(active)`: View then asks before leaving.
- `useSuppressNewListing(listingId)`: the seller's own success screen raises no public banner for that car.

I passes its watch as `watch={{ matches(facts) }}` on the provider; Matches only is offered once it does.
