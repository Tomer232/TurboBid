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
| `AnnouncementsProvider.tsx` | The feed subscription, recent-list reads and polling, account isolation, and the hooks for other flows |
| `useProtectedActivity.ts` | Detects typing and open modal dialogs |
| `NewListingBanner.tsx` | The banner and its polite live region |
| `JustListedMenu.tsx` | The pull-open list and the All / Matches only / Mute choice |
| `ViewListingLink.tsx`, `PublicationSummary.tsx` | The localized link and the car in brief, shared by both |

## Mounting

Wrap the localized shell in `AnnouncementsProvider` (inside the session and intl providers), render `NewListingBanner` once anywhere inside it, and put `JustListedMenu` in the header. Strings come from the `announcements` catalogue namespace.

## Hooks for other flows

All three are safe without the provider.

- `useHoldNewListings(active)`: banners wait while `active` and come back as one summary. Typing in a text field and an open modal dialog are detected without it; uploads need it.
- `useUnsavedChanges(active)`: View then asks before leaving.
- `useSuppressNewListing(listingId)`: the seller's own success screen raises no public banner for that car.

I passes its watch as `watch={{ matches(facts) }}` on the provider; Matches only is offered once it does.
