# 059A · Logo opens a clean homepage

Read the [queue and shared delivery rules](../059-home-and-selling.md) and [ADR 013](../../adr/013-chat-first-selling.md) before starting. They are part of this assignment.

## Goal and starting point

Request 1. Course §§3, 5, 9. W-1/10, Q-11/12, I-2, NF-26. Begin at `web/src/components/header/SiteHeader.tsx`, `home/HomeSearch.tsx`, `home/FilterPanel.tsx`, `conversation/ConversationProvider.tsx`, `ConversationShell.tsx` and `web/src/lib/browse-query.ts`. The logo only navigates to `/`. URL filters disappear but the persistent provider can render the previous AI results again.

## Requirements and interfaces

- **HR-1** One normal logo activation anywhere goes to the current locale's live home, no query or hash, default sort, first page and top of the active scroll container. Clear visible AI results, filters, hidden refinement inputs, expanded “more”, restored-search intent, sort, panels, errors and current car subject. End the active seller view without deleting its saved state. Preserve session, locale, watch settings and previous chat turns. Collapse the chat. Repeated activation already at home is effective and idempotent.
- **HR-2** Keep a real home link for keyboard, modified click, new tab and no-JS fallback. Restrict the reset to current-tab logo activation. Browser Back from a car to results must still restore the selected filters, results and available scroll without a paid search. Opening an old search explicitly may restore it. Never silently reuse its constraints for the next fresh search. Preserve existing sign-out and new-conversation resets.
- **HR-3** Provide one active-view reset action in the shared conversation layer, distinct from the destructive new-conversation reset. Invalidate pending search/restore callbacks before navigation. A late result may settle its historical turn only. It cannot repopulate the active view, switch into selling or focus a hidden input. Coordinate with 059I's pending-save protection. No new endpoint or persistent history.

## Acceptance

1. **A1** In HE and EN start from URL filters, closed auctions, page two, sort, “show more”, AI result refinements, an empty search and a listing. Activate the logo. Verify clean URL, live hero, no active filters, no selected listing and scroll at top. On the same home path repeat with an active search.
2. **A2** Replace the shared logo/Back expectation around `web/e2e/conversation.spec.ts` lines 276–290 with two independent journeys. Back retains filters and search. Logo clears both but keeps history reopenable. An unrelated follow-up has no previous match. Assert no extra find call.
3. **A3** Resolve deferred search success, failure, sell intent and restore after reset in either order. No reappearance, duplicate request or stale focus. Opening home in a new tab leaves the original unchanged.
4. **A4** Existing seller draft, unread notifications and saved preference survive. Account switch still clears private turns. Pending changes follow the save-or-stay rule in I.

## Bounds and scope

Visible reset feedback within 200 ms. Zero additional model calls or mutations from the logo. Preserve successful saves on offline navigation. Builder owns state factoring and focus management. Do not change provider account isolation, history retention policy, ranking or banner matching.
