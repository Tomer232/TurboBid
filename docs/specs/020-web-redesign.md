# 020 Web redesign: chat bar, auction home, car page

## 1. Goal

Replace the generic look of the web UI with a dark auction layout driven by one floating chat bar. The home page shows a featured car, two short rows and the full list; typing in the bar replaces them with the cars that match. The car page is rebuilt around the photos, three shield badges, a price bar and a specs table, and the same bar answers questions about that car.

Requirements: W-1, W-2, W-9, W-10, I-1 to I-5, I-13, Q-1, Q-11, B-6, B-7, L-11. `docs/spec.md` and `docs/requirements.md` need no change: W-1 and W-2 already ask for a chat input on browse and at the bottom of the listing.

This spec is **web only**. It uses the routes that exist today and changes no contract. What the pages want from the API and do not get yet is listed in section 9; each item is a later spec.

Tomer approved the look on 6 Dec 2026 from a mock (home, home in Hebrew, car page). The mock is private to him, so everything a Builder needs is written here.

| Part | Scope | Order |
|---|---|---|
| 020a | Theme, header, the shared card, the chat bar, the home page | first |
| 020b | The car page | after 020a merges (both touch the shell and the card) |

## 2. Pages

| Page | Route | Change |
|---|---|---|
| Home | `/[locale]` | Rebuilt: sections 4.3 to 4.5 |
| Closed auctions | `/[locale]?status=closed` | The full list only (HM-12) |
| Car page | `/[locale]/listings/[id]` | Rebuilt: section 4.6 |
| Sell, seller listing, my listings, my bids, sign in, sign up, not found | unchanged routes | New theme and header only. No layout change |

## 3. Design rules that change

The Architect updates `docs/design/README.md` in the PR that adds this spec. The Builder follows the rules below; `docs/design/tokens.json` keeps its values.

- **DR-1 Dark only.** The site renders the dark theme for every visitor, whatever the system setting. `tokens.json` keeps the light values for later; `build-tokens.mjs` writes the dark values into `:root` and sets `color-scheme: dark`.
- **DR-2 `brand` is the primary action.** It was "the bid only". It now colours the current price and the one primary button of a surface: Find, Ask, Place bid.
- **DR-3 One shadow, one haze.** "No shadows, no gradients" still holds everywhere except the floating chat bar and the answer card above it (CB-2, CB-3).
- **DR-4 Badges are shields** on the car page (CP-4). On cards they stay small pills.
- **DR-5 Card.** The price and time left sit below the unobstructed photo (CD-1).

## 4. Functional requirements

### 4.1 Shell (020a)

- **SH-1** Header, one row, content width 1,200px: the wordmark (links home), then `Auctions` (`/`), `Sell a car` (`/sell`), `Closed auctions` (`/?status=closed`), then at the inline end the language switch and the account menu or `Sign in`. The current page's link is marked with `aria-current`.
- **SH-2** Under 700px the three links move into a menu button. The wordmark, the language switch and the account control stay visible.
- **SH-3** Every page keeps a bottom padding of at least 140px on pages that show the chat bar, so the last content can scroll clear of it.

### 4.2 Listing card (020a)

One component, used by every row and list on both pages.

```
┌──────────────────────────┐
│                          │  photo, 4:3, radius-md, object-fit cover
│                          │  surface-2 with "No photo" when there is none
│                          │
└──────────────────────────┘
2d 4h             ₪84,500
Toyota Corolla Hybrid 2021     15px, weight 600
61,200 km · automatic          12px mono, ink-muted
[✓ Identity] [✓ History] [– Condition]
```

- **CD-1** Keep the photo unobstructed. Directly below it, show the time left (`TimeLeftText`) and the current bid or starting price. Allow the details to wrap within narrow cards. A closed listing shows its outcome here.
- **CD-2** Name: make, commercial model, trim and year per [spec 026](026-buyer-listing-titles.md). Facts line: mileage and gearbox, each left out when missing.
- **CD-3** Three badge pills in the fixed order identity, history, condition. Each is an icon and the badge name on the colour's tint (W-9): green `verified` tick, yellow `seller` dash, red `flag` X, grey `ink-muted` on `surface-2` with an empty circle. No badges yet: the existing "Checks not ready" line.
- **CD-4** The whole card is one link to the car page. No border or background in rows and lists.
- **CD-5** Result variant (HM-9): `surface-1`, 1px `line`, radius-md, 10px padding, and the "why" line under a hairline at the bottom.
- **CD-6** Compact variant (CP-12): photo 96x72 at the inline start; name, time left and price stacked beside it; `surface-1`, 1px `line`.

### 4.3 Chat bar (020a, extended on the car page by 020b)

```
        page content scrolls underneath, softened by the haze
   ┌──────────────────────────────────────────────────────────┐
   │ thin card: answer, notice or error (only when there is one)│
   └──────────────────────────────────────────────────────────┘
   ╭──────────────────────────────────────────────────────────╮
   │  Type your search here                          ( Find ) │
   ╰──────────────────────────────────────────────────────────╯
```

- **CB-1** One bar, fixed to the bottom of the window, centred, at most 760px wide with 24px side gutters (16px under 700px). It shows on the home page in its live view and on a live car page. It does not show on closed auctions, a closed car, or any other page.
- **CB-2** The bar: height 60px, radius 30px, `surface-1`, 1px `line-strong`, shadow `0 12px 32px rgb(0 0 0 / 0.6)`. Inside: a borderless text input and one `brand` button (height 44px, radius 22px). Nothing else: no heading, no example chips, no helper line.
- **CB-3** The haze is a separate layer behind the bar, never a style on the bar itself: full width, from the window's bottom to 48px above the bar, a gradient from `surface-0` at 90% to transparent, with a 6px backdrop blur, faded out at its top edge by a mask. It takes no pointer events. Where backdrop blur is not supported, the gradient alone is enough.
- **CB-4** Placeholder, `ink-muted`: "Type your search here" on home, "Type your question about this car" on a car page. The input has a visually hidden label. Button: "Find" on home, "Ask" on a car page. Enter submits.
  - **CB-4.a (amended 10 Dec 2026)** The whole placeholder is visible at 360 px and 390 px wide in both locales, and an empty input follows the page's direction, so a Hebrew placeholder is aligned right and never cut at its start. Copy changed for it: car page "Ask about this car" / "שאלה על הרכב", car-page button in Hebrew "שליחה"; home find in Hebrew "איזה רכב מחפשים?"; sell answer in Hebrew "התשובה שלכם". At 360 px and above, the English home prompt stays "Type your search here". Below 360 px, use "Find a car" / "חיפוש רכב" on home so the entire prompt fits at 320 px (061H U7.1). Keep the full accessible name at every width. The English sell placeholder and every other label are unchanged.
- **CB-5** The text rules are the ones in `lib/question-text.ts` today (`FIND_LIMITS`, `QUESTION_LIMITS`). A text that breaks them is not sent; the reason shows in the thin card.
- **CB-6** While a request is pending the button is disabled and the thin card shows the existing loading sentence, announced through `role="status"`.
- **CB-7** The thin card sits 10px above the bar: `surface-1`, 1px `line`, radius-lg, the same shadow, 14px text, a close button. It holds one thing at a time: a loading line, a refusal (`429` with the minutes to wait, `503`, a text problem), or on a car page the answer (CP-14). A transient error uses the card itself with an icon and accessible text. Keep the close button and dismiss the error after five seconds. Each new error starts a fresh timer. Dismissal preserves the draft and history. Never let an old timer dismiss a newer message.
- **CB-8** The bar is part of the page's tab order after the main content and has a skip link target. It never takes focus on load.

### 4.4 Home, browsing (020a)

```
┌ header ────────────────────────────────────────────────────────────┐
├────────────────────────────────────────────────────────────────────┤
│ ┌─────────────────────────────┬──────────────┬──────────────┐      │
│ │ FEATURED                    │   photo 2    │   photo 3    │      │
│ │        photo 1              ├──────────────┼──────────────┤      │
│ │ [2d 4h  Bid ₪84,500]        │   photo 4    │ photo 5 [‹][›]│     │
│ └─────────────────────────────┴──────────────┴──────────────┘      │
│ Toyota Corolla Hybrid 2021  61,200 km · automatic  [✓][✓][✓]       │
│                                                                    │
│ Ending soon          See all │ Best documented          See all    │
│ [card] [card] [card]         │ [card] [card] [card]                │
│                                                                    │
│ All auctions                                    [Filter] [Sort]    │
│ [card] [card] [card] [card]                                        │
│ [card] [card] [card] [card]      ... more load on scroll           │
│                    ╭ chat bar ╮                                    │
└────────────────────────────────────────────────────────────────────┘
```

- **HM-1 Featured.** The first 5 listings of `GET /listings?status=live&sort=rank`. One is shown at a time.
- **HM-1.a Their photos.** A list response carries only each listing's cover (`ListingOut.photos`: "Lists carry the cover only"), so the list alone cannot tell a 5-photo car from a 1-photo car. The home page therefore reads `GET /listings/{id}` for each featured listing, at most 5 requests, sent together with the page's other requests, and builds the mosaic from that answer's `photos`. Until a listing's answer arrives, and if it fails, that car shows the single-cover layout from the list response; a failed detail request shows no error. No contract change.
- **HM-2** Featured uses the responsive cover and side-photo layout defined in [spec 025](025-wide-photo-collage.md).
- **HM-3** On the cover: a "Featured" label at the top inline start, which adds "all checks green" only when the three badges are green; and the CD-1 pill, with the word "Bid" before the price. The whole mosaic links to the car page.
- **HM-4** Previous and next buttons, 44px, at the bottom inline end of the mosaic, shown when there is more than one featured car. The mosaic also advances by itself every 8 seconds. It pauses on hover, on focus inside it and while the tab is hidden, and it never advances by itself when the visitor prefers reduced motion. The arrows are mirrored in Hebrew (I-3).
- **HM-5** Under the mosaic, one wrapping row holds the buyer-facing title from spec 026 in `h1`, the facts line in mono and the three badge pills.
- **HM-6 Two rows**, side by side from 1,000px, stacked below it: "Ending soon" (`sort=ending`, 3 cards) and "Best documented" (`sort=rank`, 3 cards). Each has a "See all" link that sets the list's sort (HM-8) and scrolls to it. A car may appear in a row and in Featured.
- **HM-7 All auctions.** Heading, then at the inline end a Filter button and a Sort button, each with an icon and a word. Cards 4 across from 1,000px, 3 from 700px, 2 from 480px, 1 below. 12 per page; the next page loads when the end of the list comes within 400px of the window, with a status line while it loads and "That is every live car" at the end.
- **HM-8** Filter opens a panel with the fields `BrowseFilters` has today; the button shows how many are set. Sort offers "Best documented" (`rank`, the default) and "Ending soonest" (`ending`). Both keep their state in the URL query as today (`lib/browse-query.ts`), so a reload and the back button keep the list.
- **HM-9** No live listings at all: one sentence and a link to `/sell`; no Featured, no rows.
- **HM-10** A failed list request shows `ProblemMessage` in that section only; the other sections still render.
- **HM-11** The page title and the "show closed" link of today's heading are removed; `Closed auctions` in the header replaces the link.
- **HM-12 Closed auctions** (`?status=closed`): the heading "Closed auctions", the Filter button and the list. No Featured, no rows, no Sort, no chat bar.

### 4.5 Home, after a search (020a)

```
WHAT WE SEARCHED FOR  (Make: Toyota ✕) (Up to ₪80,000 ✕)   Back to all auctions
5 live cars match, best first
[result] [result] [result] [result] [result]
                   ╭ chat bar, the text still in it ╮
```

- **HM-13** Find calls `POST /listings/find` with the text. On an answer, Featured, the two rows and All auctions are replaced by the results; nothing else on the page moves. The text stays in the bar, so it can be changed and sent again.
- **HM-14** First line: the label "What we searched for", one chip per filter the API applied (the `FilterChips` rules of 015c), and "Back to all auctions", which restores the browsing view and empties the bar.
- **HM-15** Each chip has a remove control with its own accessible name. Removing one shows the live cars for the remaining filters from `GET /listings` (`sort=rank`), as plain cards with no "why" line and the heading "N live cars". Removing the last chip is "Back to all auctions".
- **HM-16** Heading in `h1`: "N live cars match, best first". Keep the result cards (CD-5) in API order. Size columns to the available page pane and number of matches, up to five across. Three matches on a wide pane should share the row without reserving two empty slots. Reflow when chat opens or the pane narrows. The "why" line is in the request's language (015c FC-4). [Spec 058](058-find-show-all.md) adds the count of every match, the button that shows the rest and the top-match mark.
- **HM-17** No match: the chips and one sentence saying nothing live matches, so the visitor sees what to remove.
- **HM-18** The search state lives in the page only. A reload returns to the browsing view.

### 4.6 Car page (020b)

```
┌ header ────────────────────────────────────────────────────────────┐
│ Toyota Corolla Hybrid 2021                                         │
│ ┌─────────────────────────────┬──────────────┬──────────────┐      │
│ │        photo 1              │   photo 2    │   photo 3    │      │
│ │                             ├──────────────┼──────────────┤      │
│ │                             │   photo 4    │ 5 [All photos (7)]  │
│ └─────────────────────────────┴──────────────┴──────────────┘      │
│ ┌───────────┐┌───────────┐┌───────────┐      Ending soon           │
│ │◈ Identity ││◈ History  ││◈ Condition│                            │
│ └───────────┘└───────────┘└───────────┘                            │
│ ┌──────────────────────────────────────┐    ┌───────────────┐      │
│ │ ₪84,500  2d 4h  11  [RESERVE MET]    │    │ compact card  │      │
│ │ HIGH BID TIME   BIDS     (Place bid) │    ├───────────────┤      │
│ └──────────────────────────────────────┘    │ compact card  │      │
│ ┌ specs, two columns ──────────────────┐    ├───────────────┤      │
│ │ Make      Toyota │ Fuel     Hybrid   │    │ compact card  │      │
│ │ Model    Corolla │ Gearbox  Auto     │    └───────────────┘      │
│ └──────────────────────────────────────┘                           │
│ From the seller · About this model · Questions and answers         │
│        ╭ thin answer card ╮                                        │
│        ╭ chat bar ───────╮                                         │
└────────────────────────────────────────────────────────────────────┘
```

- **CP-1** The buyer-facing title from spec 026 appears in 36px display type. Seller text belongs in the description section.
- **CP-2** The listing gallery shares the Featured photo layout defined in [spec 025](025-wide-photo-collage.md). Its photos open the viewer.
- **CP-3** "All photos (n)" on the last cell, and a click on any photo, open a full-window viewer: one photo at a time, previous and next, the count, Escape and a close button, focus returned to the photo that opened it. Built on the native `<dialog>`; no new dependency.
- **CP-4 Shield badges.** Three tiles in one row above the price bar (stacked under 700px), each on the colour's tint: a shield icon 44x50 filled with the badge colour, holding a tick (green), a dash (yellow), an X (red) or nothing (grey); then two lines: a headline in 17px display type and the first reason of that badge in 13px.
- **CP-5** The headline is one catalogue string per badge and colour, twelve in each language. English: Identity verified / unconfirmed / mismatch / not checked; History clean / partial / flagged / not checked; Condition verified / partial / flagged / not checked. The reason line is rendered from the reason's rule id as on today's badge list (I-6).
- **CP-6** A tile is a button. It opens a panel directly under the row with that badge's reasons, sources, coverage and missing items: the content `BadgeRow` renders today. One panel is open at a time; the tile carries `aria-expanded`. The large "Checks" section of today's page is removed.
- **CP-7 Price bar**, `surface-1`, 1px `line`, radius-md, one wrapping row, values on a common baseline, in this order: the high bid in 34px mono `brand` with the label "High bid" ("Starting price" when there are no bids); time left; the number of bids; a "Reserve met" or "Reserve not met" pill when the listing has a reserve; and at the inline end the `brand` button "Place bid". It keeps updating as today (`useLiveListing`).
- **CP-8** "Place bid" opens the existing bid form and the bid history in a panel under the bar. Signed out, it links to sign-in and comes back to this page. A closed listing shows `AuctionOutcome` in the bar and no button. All bid rules and messages are the ones of spec 002 and 010a (B-6, B-7).
- **CP-9 Specs table**: label and value rows in two columns from 700px, on `surface-1` with hairlines between rows, labels in `ink-muted`, values at weight 600. Rows, each left out when empty: clean make, commercial model, trim, year, mileage with its source, fuel, gearbox, colour, owner type, number of owners, original use, seller. Plate and registry identifiers are grouped in the closed verification disclosure (spec 026). Under it one line: "Source: Ministry of Transport registry, data of <date>" from `registry_data_date`.
- **CP-10** Below the table, in this order: "From the seller" (the description, as typed, I-12), the model statistics panel, the documents' verified facts, and "Questions and answers" (the published list and the seller's reply forms of 010c). The question box of today's Q&A section is removed; the chat bar replaces it.
- **CP-11** Layout from 1,000px: a main column and a 280px sidebar; below it the sidebar moves under the main column. The price is never pinned on mobile; the chat bar is the only fixed element.
- **CP-12 Sidebar** "Ending soon": up to 4 other live listings (`sort=ending`, this car left out) as compact cards (CD-6). Its first card's top edge is level with the top edge of the price bar. With no other live listing the sidebar is not rendered and the main column takes the width.
- **CP-13 Asking.** The bar posts to the existing questions route. It shows for the visitors who can use today's question box; a signed-out visitor who submits gets a thin card with "Sign in to ask" and the sign-in link, and the text is kept.
- **CP-14 The answer** shows in the thin card: the question in `ink-muted`, then the answer, then a source link that scrolls to that question in the Q&A list. At most two lines; longer answers end with "more", which also scrolls to the full answer with its quotes. A published answer is added to the Q&A list at the same moment. `declined` and `failed` show their existing private notice in the card.
- **CP-15** The answer text is `ink`. Colouring it green, yellow or red by what it found needs a field the API does not return yet (section 9).

### 4.7 Languages (both parts)

- **LG-1** Every new string is in `web/messages/ui/he.json` and `en.json` (I-1). The Hebrew is the Builder's draft; Tomer reviews it.
- **LG-2** Spec 025 keeps the photo order fixed with the cover on the physical left in both languages. Other layout follows I-3: in Hebrew the arrows and their order mirror, and the price bar starts with the high bid at the right.
- **LG-3** Prices, time left, mileage, plates and years read left to right inside Hebrew text (I-4), formatted by `useFormats` (I-5).

## 5. Non-functional requirements

| | Requirement |
|---|---|
| Dependencies | No new runtime dependency. Icons from `lucide-react`; the shield is one inline SVG component |
| Requests | Home renders on the server from 3 list calls at most (rank, ending, first page of the list), plus one listing call for each featured car, at most 5 (HM-1.a). Each further page of the list is one call. The car page adds one call for the sidebar |
| Images | Every photo has a fixed aspect ratio, so nothing shifts as it loads. The cover is loaded with priority; every other photo is lazy and has a `sizes` value for its cell |
| Motion | The only motion is the featured advance and the viewer's slide. Both are off under `prefers-reduced-motion` |
| Accessibility | No serious or critical axe violation on home (both states) and the car page, in both locales. Every control is reachable by keyboard and has a visible `brand` focus ring. Text contrast at least 4.5:1, also over photos (the pill and labels have their own solid background) |
| Failure | A failed section shows its own message; the rest of the page works. The chat bar never loses the typed text on an error |
| Code | The rules of "Code a human can read" in `CLAUDE.md`. Components and files that the redesign makes unused are deleted in the same PR |

## 6. Interfaces

No contract changes. Routes used, all existing:

| Use | Route |
|---|---|
| Featured, Best documented, the list | `GET /api/v1/listings?status&sort=rank|ending&page&page_size` plus the filter parameters |
| Search | `POST /api/v1/listings/find` |
| Car page | `GET /api/v1/listings/{id}`, `/bids`, `/questions`; `POST /bids`, `POST /questions` |
| Photos | `GET /api/v1/listings/{id}/photos/{photo_id}` |

## 7. Acceptance criteria

API mocked in every test, as in 010. "Both locales" means the test runs in `he` and `en`.

**020a**

1. **AC-1 (DR-1)** With the browser set to a light colour scheme, `:root` still carries the dark token values and `color-scheme` is `dark`.
2. **AC-2 (SH-1, SH-2)** The header shows the three links at 1,280px and a menu button holding them at 390px; the current page's link has `aria-current`.
3. **AC-3 (CD-1 to CD-3)** A card shows the pill with time left and price, the name, the facts line and three badge pills, each with an icon and a word; a closed listing shows its outcome; a listing with no photo shows the placeholder.
4. **AC-4 (CB-1)** The bar is present on home and on a live car page, and absent on closed auctions, a closed car, sell, sign-in and my bids.
5. **AC-5 (CB-2, CB-4)** The bar contains exactly one input and one button; the placeholder and the button text match the page, both locales.
6. **AC-6 (CB-3)** The bar's own opacity is 1 and a card scrolled under the bar is not visible through it.
7. **AC-7 (CB-5 to CB-7)** A too-short text is not sent and its reason shows in the thin card; a pending request disables the button; `429` shows the minutes to wait; after each of these the typed text is still in the input.
8. **AC-8 (HM-1 to HM-3)** Featured shows the first listing of the rank list, with its photos read from that listing's own route (HM-1.a; at most 5 such requests for the page, and a failed one leaves the single cover with no error): the responsive photo layout in spec 025, including partial sets and the single-cover fallback; "all checks green" appears only when the three badges are green.
9. **AC-9 (HM-4)** Next and previous change the featured car; it advances by itself after 8 seconds; it does not while hovered, and never under `prefers-reduced-motion`.
10. **AC-10 (HM-6)** The two rows show 3 cards each from their own sort; "See all" sets the list's sort and moves focus to the list.
11. **AC-11 (HM-7)** The list shows 12 cards, loads the next 12 when scrolled to its end, and shows the end line after the last page.
12. **AC-12 (HM-8)** A filter set in the panel and a sort choice appear in the URL and survive a reload; the Filter button shows the count.
13. **AC-13 (HM-12)** `?status=closed` shows the list only, with no Featured, rows, Sort or chat bar.
14. **AC-14 (HM-13, HM-14, HM-16)** After Find, Featured, the rows and the list are gone, the chips match the returned filters, the heading carries the count, up to 5 result cards each show their "why" line, and the text is still in the bar. "Back to all auctions" restores the browsing view and empties the bar.
15. **AC-15 (HM-15)** Removing one of two chips requests `GET /listings` with the remaining filter and shows plain cards; removing the last one restores the browsing view.
16. **AC-16 (HM-17)** A search with no match shows the chips and the no-match sentence.
17. **AC-17 (I-13, LG-1 to LG-3)** The I-13 page test covers home in its three states (browsing, results, closed) in both locales. In Hebrew the cover stays on the physical left per spec 025 and a price inside the pill reads left to right.
18. **AC-18 (NFR)** axe finds no serious or critical violation on home, browsing and results, both locales.

**020b**

19. **AC-19 (CP-2, CP-3)** The gallery follows the photo-count rules; "All photos" opens the viewer; arrow keys move between photos; Escape closes it and focus returns to the opener.
20. **AC-20 (CP-4, CP-5)** Three tiles appear above the price bar, each with the shield mark of its colour and the headline of its badge and colour, both locales; a listing with no badges shows three grey tiles.
21. **AC-21 (CP-6)** Activating a tile opens its reasons panel and sets `aria-expanded`; activating another closes the first.
22. **AC-22 (CP-7)** The price bar's first item is the high bid; a listing with no bids says "Starting price"; the reserve pill appears only when there is a reserve; a new bid from `useLiveListing` updates the amount and the count.
23. **AC-23 (CP-8)** "Place bid" opens the bid form for a signed-in visitor and links to sign-in for a signed-out one; a closed listing shows its outcome and no button. The existing bid tests still pass.
24. **AC-24 (CP-9)** The specs table shows a row for every value the API returned and none for a missing one, with the registry date under it.
25. **AC-25 (CP-12)** The sidebar shows up to 4 other live cars and never this one; with none, it is not rendered.
26. **AC-26 (CP-13, CP-14)** A signed-in visitor's question shows its answer in the thin card and in the Q&A list; a signed-out submit shows "Sign in to ask" and keeps the text; `declined` and `failed` show their notice in the card only.
27. **AC-27 (I-13, NFR)** The I-13 page test and the axe check cover the car page, live and closed, both locales.

## 8. Out of scope

- Any change to listing-service, agent-service or the contracts.
- The AI summary of a car, approved by the seller (its own spec).
- Follow-up questions in one chat (Q-10), the price range (on hold), a light theme.
- Keeping the search in the URL.
- Demo listings and their photos.

## 9. What the pages still want from the API

Each is a contract change, so each is a later spec and waits its turn on that service.

| Wanted | Why | Where it lands |
|---|---|---|
| Colour as a find filter | "Toyota, white, 80 thousand" should filter on white; today colour is not in the filter set | agent-service and listing-service, extends 015 |
| A verdict on each answer (good, caution, bad, none) | CP-15: colour the answer text green, yellow or red | listing-service, extends 008 |
| More registry fields on the car: engine, power, seats, body, safety level, pollution level, tyres | CP-9: a fuller specs table | listing-service, extends 014 |
| The seller-approved AI summary | Replaces "From the seller" as the main text of the car page | agent-service and listing-service, new spec |
| 10 to 15 real listings with photos | Featured needs cars with 5 photos; the rows and the list need volume | a load command, new spec; Tomer collects the cars |

## 10. Left to the Builder

Component and file layout; the exact breakpoints inside the ranges given; how the Filter panel is shown (popover or sheet); the viewer's internals; how the featured timer is written; the wording of new strings inside the meanings given here; which existing components are reshaped and which are replaced.

## 11. Decided in the 020a review (7 Dec 2026)

020a merged as PR #101. What moves to 020b, and what 020b adds:

- **The chat bar on the live car page moves to 020b.** CB-1's car-page half, and the car-page halves of AC-4 and AC-5, are built with CP-13 and CP-14, when the bar can send a question and today's question box is removed. 020a shows the bar on home only.
- **CD-6, the compact card, moves to 020b**, where the sidebar (CP-12) first uses it.
- **HM-19 (020b) One `h1` on home, always.** Featured holds home's `h1` (HM-5). When Featured is not rendered (no live listing, or the rank request failed) the page has no `h1` today. In those two cases the page renders a visually hidden `h1` with the page's name, in both languages.
- **Unused catalogue keys (020b):** the `find.why` keys in `web/messages/ui/{he,en}.json` are no longer read (the "why" line comes from the API); 020b removes them.
- **Accepted from 020a:** breakpoints at 480, 700 and 1,000px; the Filter panel as a popover holding a GET form; under 700px Featured shows the cover alone and its arrows sit at the top of the cover, because the pill takes the bottom; the find placeholder "Type your search here"; focus goes to the bar's input after "Back to all auctions".

28. **AC-28 (HM-19, 020b)** With no live listing, and with the rank request failing, home has exactly one `h1`, both locales.

## 12. Decided in the 020b review (7 Dec 2026)

020b merged as PR #106.

- **The `find.why` keys stay.** Section 11 called them unused; that was wrong. listing-service reads `web/messages/ui/{he,en}.json` `find.why` to build each result's "why" line (`services/listing/src/listing/find_why.py`). Removing them broke 9 listing tests, and the Builder restored them.
- **Bid history (B-6) for everyone.** CP-8 put the history only behind "Place bid", which a signed-out visitor and a closed car do not have. The number of bids in the price bar is a button that opens the history alone, live or closed.
- **CP-11 replaces 010's "the bid bar is reachable on a phone" test:** the chat bar is the car page's only fixed element, and the test now checks that.
- **Accepted:** the bar shows unless the visitor is known to be the seller; the typed text stays after a refusal or a failed answer and is cleared after an answer; a badge with no check is a grey tile with nothing to open; under 700px the gallery shows the cover with "All photos" on it; opening a badge panel pushes the price bar and the sidebar down together.

