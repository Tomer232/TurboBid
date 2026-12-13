# TurboBid frontend UI/UX build spec

> **Source handoff, preserved below.** Implement [061A–I](061/README.md) using the [13 December queue](../next-steps.md). Tomer confirmed chat-first selling, no Sell tab and all visual phases before Wednesday, followed by a release rerun. The linked overrides govern behavior, breakpoints, header height, missing data and branch ownership. Registry comparisons own number 060.

Dec 13, 2026 · @Tomer Karmazin

## How to use this spec

Command for the agent: **"Build the updated frontend UI/UX per the TurboBid build spec."** The agent works through the Implementation todo list in order and is done only when every Acceptance check passes.

Rules for the agent:

- The design canvas is the source of truth for anything visual. Where this spec and the canvas disagree, the canvas wins. Where the canvas and the live code disagree, the canvas wins.
- Change the presentation layer only. Keep existing routes, API calls, auth and data models. If a screen needs data the API does not return, add a typed placeholder and list it in the PR description; never invent values.
- Reuse one shared component per pattern (header, car card, seller badge, history badge, chat bar). No copy-pasted markup per page.
- Put every colour, font and radius in one tokens file (CSS variables or the Tailwind theme) and reference only those names in components.
- Car photos come from the listing's real images. Where none exist, show the neutral photo placeholder, never stock photos.
- Work in a branch, one commit per todo phase, and open a PR at the end with before/after screenshots at 1440, 1440×900 and 390 widths.

## Source of truth

The design lives on one canvas: [TurboBid UI, every screen and component](https://claude.ai/code/artifact/7042aec1-448c-4ea8-9393-c55d90d42374). Open each artboard and copy its exact sizes, colours and copy.

| Artboard | What it is | Frame |
| --- | --- | --- |
| Main (Home) | Home, interactive agent search | 1440 × 2540, fluid |
| LaptopHome | Home at 1440 × 900 | fixed |
| HomePhone / HomePhoneChat | Home on iPhone, chat closed / open | 390 × 844 |
| ClosedAuctions | Closed auctions list | 1440 × 790, fluid |
| Find | Find results | 1440 × 980, fluid |
| Listing | Listing page, live | 1440 × 2662, fluid |
| Listing-Closed | Listing page, closed | 1440 × 2668, fluid |
| Sell | Sell a car (form) | 1440 × 1600, fluid |
| SellChat | Sell your car (chat) | 1440 × 900, fluid |
| SellerListing | Seller's listing, draft | 1440 × 1320, fluid |
| SignIn / SignUp | Auth | 1440 × 700 / 750 |
| MyBids | My bids | 1440 × 700 |
| MyListings | My listings | 1440 × 1530 |
| Notifications | Notifications | 1440 × 735 |
| NotFound | 404 | 1440 × 470 |
| SiteHeader | Shared header component | 1440 × 69 |
| Foundations | Tokens, type, logo | sheet |
| Sheet-\* (10 sheets) | Every state of every component: UI primitives (shadcn), header/home/find/chat, cards, listing, auction, badges, questions/conversation, sell/sell chat, seller, auth/account/notifications/errors | sheets |

The component sheets are the reference for states not shown on a screen (empty, loading, error, disabled, hover, focus). The UI primitives sheet is drawn on shadcn/ui, so build the primitives on shadcn/ui and restyle them with the tokens below.

**Token conflict to know about.** The design-system file installed on the canvas (`ds/turbobid/tokens.json`) holds only the light and dark columns: Archivo, IBM Plex Sans, brand #c2410c, white cards, radii of 4/8/14 px. Neither column is shipped. The live site uses the Paper column of the repo's `docs/design/tokens.json`, which the Foundations sheet copies from the live CSS bundle. **Build from the Design tokens section below, which matches Foundations and every screen.**

## Design tokens

The site ships one theme, **Paper ("Photo Finish")**. Put these values in `globals.css` `:root` and the Tailwind `@theme`, and map the shadcn variables onto them. The light and dark columns in tokens.json are not shipped.

### Colour

| Token | Hex | Use |
| --- | --- | --- |
| surface-0 | #f5f2e9 | Page background |
| surface-1 | #fbf9f3 | Cards, panels, bid box, inputs, menus, dialogs |
| surface-2 | #ece8df | Outline-button hover, skeletons, default alert, photo placeholder |
| surface-3 | #e3dfd3 | Neutral pills, disabled primary button, question bubble |
| line | #c7c5bb | Hairlines and card borders (the default border) |
| line-strong | #8a887e | Input and select borders (shadcn --input, --ring) |
| ink | #20201e | Primary text, primary button, header rule, popover borders |
| ink-soft | #373732 | Ink-button hover, nav links at rest, the italic year |
| ink-muted | #545650 | Secondary text, captions, stat labels, timestamps |
| brand | #be391a | "Bid" in the wordmark, the wheel, link hover, highlighted menu item |
| on-brand | #fffdf7 | Text on brand or flag fills |
| signal | #ff592d | Slanted rule before eyebrow labels, live dot, counters. Never text |
| focus | #7653c9 | Keyboard focus ring |
| top-pick | #c99a2e | Gold frame and glow of the top search match. Never text |
| verified / -mark / -tint | #24482e / #187d3e / #cbe5cd | Green: verified, reserve met, winning, live |
| model / -tint | #2a3a5c / #dce2ec | "About this model, not this car" |
| seller / -mark / -tint | #4c3803 / #a06b06 / #f5df99 | Yellow: the seller's own statement, not verified |
| flag / -mark / -tint | #8e2a15 / #bf2a15 / #f6cec5 | Red: failed checks, form errors, reserve not met, outbid (shadcn --destructive) |
| agent / agent-tint / agent-ink | #d8c8ff / #ebe3ff / #423066 | Agent entry points and answers / chips the agent understood / text on agent fills |

shadcn mapping: --background = surface-0; --card and --popover = surface-1; --muted, --accent, --secondary = surface-2; --foreground = ink; --muted-foreground = ink-muted; --destructive = flag; --border = line; --input and --ring = line-strong; --primary = brand; --primary-foreground = on-brand. Text selection is agent lilac on ink.

### Type

Faces: display = Barlow Condensed, then Heebo, Impact, Arial Narrow. Sans = Barlow, then Heebo, Arial (Heebo first in Hebrew). Mono = IBM Plex Mono, Consolas. Load from Google Fonts: Barlow Condensed 700/800 plus 800 italic; Barlow 400–700; IBM Plex Mono 400–600; Heebo 400–900.

| Style | Spec | Use |
| --- | --- | --- |
| type-display | Barlow Condensed 800, 88/80, -0.035em, uppercase | Listing title: clamp(48px, 6.2vw, 96px)/0.9. Home hero: clamp(38px, 4.8cqi, 80px)/0.95 |
| type-h1 | Barlow Condensed 800, 56/54, -0.025em, uppercase | Page titles |
| type-h2 | Barlow Condensed 800, 34/34, -0.02em, uppercase | Section titles, every dialog title |
| card title | Barlow Condensed 800, 24/24, -0.02em, uppercase | Car card model name |
| year | Display italic 800, ink-soft, 0.82em | The year after a model name |
| Hebrew headlines | Heebo 850, line-height 1.08, -0.01em | Replaces the condensed face in Hebrew |
| type-body | Barlow 400, 17/25 | The default |
| type-body-sm | Barlow 400, 15/21 | Hints, captions, table cells, alerts |
| label (form) | Barlow 600, 14/20 | Field labels |
| type-label | IBM Plex Mono 500, 11/16, 0.08em, uppercase | Eyebrows, stat labels, pills. Hebrew: Heebo 600 13px, no tracking |
| type-price | IBM Plex Mono 500, 30/34, -0.03em, tabular digits | Prices (hero high bid uses 600, 32/40) |
| bid confirm | IBM Plex Mono 500, 40/44, -0.04em | Bid confirmation amount |
| type-data | IBM Plex Mono 500, 14/20 | VINs, countdowns, dates, km |

Links: underlined, offset 4px, inherit colour, brand on hover. Nav links: no underline, 600, ink-soft, 2px ink bottom border when current, 2px line border on hover.

### Spacing, sizes, radii, shadows

- Spacing: 4 / 8 / 16 / 24 / 48 px (space-1, 2, 4, 6, 12). Tailwind's 4px step stays on.
- Fixed sizes: controls 44px tall, icon buttons 44 × 44, header 76px plus a 1px ink rule, content max-width 1420px, reading width 720px.
- Radii: 3px for buttons, inputs, selects, pills and alerts; 5px for cards, menus, popovers and skeletons; 8px for dialogs and the chat bar; 2px for the photo gallery and photo slots.
- shadow-float: 0 12px 32px rgba(32,32,30,.22), for the chat bar, open menus, popovers and dialogs.
- shadow-top-pick: 2px #c99a2e border plus 0 0 14px 2px rgba(201,154,46,.55), only on the top search match.
- Dialog overlay: ink at 45%.
- Focus: 3px solid #7653c9, offset 2px, on every interactive element; inputs use offset 0 and the border turns ink.

### Pills and badges

Every pill is the shadcn Badge: IBM Plex Mono 11/16, 500, 0.08em, uppercase, padding 4px 8px, radius 3px, gap 4px, icon 12px (16px on badge colours). Colour is never the only signal: each pill carries a word, and badge-colour pills an icon too.

- Badge colours: Green (check-circle), Yellow (alert-circle), Red (triangle), Grey (help-circle).
- Reserve (padding 2px 8px): Reserve met (green), Reserve not met (red).
- Bid standing: Winning, Won (green), Outbid (red), Lost (grey).
- Listing status: Draft, Checking, Closed (grey), Live (green), Check failed (red), Unread (grey on ink text).
- Claim levels are normal case: "About this model, not this car" (model tint plus car icon) and verified document facts (green). Seller statements are a seller-tint block with a 3px ink start border.

### Wordmark

The wheel-and-smoke SVG in brand plus "Turbo" (ink) "Bid" (brand) in Barlow Condensed 800 italic, line-height 0.9, -0.05em. Desktop (768px and up): 40px text, wheel 54 × 36. Phone: 32px, wheel 43.5 × 29. Under 375px the wheel is hidden. Motion: the smoke puff scales in once on first paint (1.1s), and the wheel spins while a page loads (1.4s, settle 1.12s). Reduced motion keeps it still.

## Shared components

Build these once and use them on every screen. Each one's full set of states is on its component sheet.

### SiteHeader (`header/SiteHeader.tsx`)

- Full-width bar on surface-0 with a 1px ink bottom rule. The inner row has max-width 1420px, padding 0 56px, a 32px gap and is about 68–76px tall.
- Left: the wordmark (links home). Then the main nav — **Auctions · Sell a car · Closed auctions** — with a 28.8px gap, using the nav-link style and `aria-current="page"` on the current item.
- Right (margin-left auto, 12px gap): the language switch "עברית" (`hreflang="he"`, 44px tall).
  - Signed out: an ink "Sign in" button (42px tall, padding 0 16px).
  - Signed in: a 42 × 42 outlined bell button with an ink count badge in the top-right corner (`aria-label="2 unread notifications"`), plus an account menu button (user icon, name truncated at 140px, chevron, `aria-haspopup="menu"`).
- Props: `signedIn`, `current` (auctions | sell | closed | none).

### Buttons

- **Primary (ink):** ink fill, surface-0 text, 1px ink border, radius 3px, 44px tall, padding 8px 16px, Barlow 600 17px. Hover: ink-soft.
- **Outline:** transparent with a 1px ink border (or line-strong for toolbar buttons). Hover: surface-2.
- **Toolbar (Filter / Sort):** 40px tall, 1px #8a887e border, type-label text, 16px stroke icon.
- **Agent:** agent-lilac fill, ink text, 48px tall, chat icon.
- **Text link button:** no fill, 600 weight, trailing icon.
- **Disabled primary:** surface-3 fill.

### CarCard (`cards/*`)

Stacked, 8px gap, with a 1px ink top rule and 12px top padding (no box, no shadow):

1. Photo, 4:3, radius 2px. Use the real photo, else a surface-3 placeholder.
2. Price strip: ink fill, surface-0 text, radius 2px, padding 4px 8px, mono 500 14/20. Time left on the left, high bid (600) on the right.
3. Title: card-title style, links to the listing. The year is part of the name.
4. Meta: mono 12/16, ink-muted: "56,415 km · Automatic".
5. Badge row (15/21 Barlow, wrap, gap 4px 12px): a SellerBadge, then a HistoryBadge.

Grid variants: 3 columns inside a home section, 4 columns in All auctions (column gap 16px, row gap 24px), and 3 or 4 in results.

The results variant is boxed: surface-1, 1px ink border, radius 5px, padding 10px. The top match gets the top-pick border and glow plus a "TOP MATCH" label at the photo's top-left (surface-0 fill, 1px gold border, type-label).

### SellerBadge (seller disclosure level)

An inline pill (padding 2px 8px 2px 4px, radius 3px) holding a 20 × 23 open shield outline with the level number in mono 700, then the text "Seller N".

| Level | Tint | Ink |
| --- | --- | --- |
| 3 | #cbe5cd | #24482e |
| 2 | #f5df99 | #4c3803 |
| 1 | #f6cec5 | #8e2a15 |
| none ("—") | #e3dfd3 | #545650 |

The large hero version is a 44 × 50 filled shield (verified-mark stroke on verified-tint) with a type-label caption "SELLER". It is `role="img"` with `aria-label="Seller disclosure 3 of 3"`.

### HistoryBadge (car check result)

The same pill shape, with a 16px car icon in the ink colour, then the label.

| Result | Tint / ink | Label |
| --- | --- | --- |
| clear | green | Clear in period checked |
| claim | yellow | Claim recorded |
| partial | grey | Partial history |
| reversal | red | Mileage reversal |

An optional warning dot sits after the label: a 16px circle in #4c3803 with "!" in surface-0. The large hero version is a 52px car icon (seller-mark stroke on seller-tint for a claim) with the caption "VEHICLE" and `aria-label="Car: Claim recorded · extent unknown"`.

### Eyebrow label

type-label text preceded by a 36–64 × 5px signal-orange bar skewed -17deg, with a 10px gap. Used for "ON SALE NOW" and similar.

### ChatBar (agent search)

- Fixed at the bottom: 24px from the bottom, centred, width min(760px, 100% − 48px).
- Form: 60px tall, radius 8px, 1px ink border, surface-1, padding 0 8px, shadow-float.
- Contents in order:
  - a 40px lilac agent tile (scan-text icon); in results mode it becomes a "Show the conversation" button
  - a visually hidden label "Describe the car you need"
  - the input (placeholder "Type your search here", max 500 characters, 17px)
  - an attach button (paperclip, sr-only label "Attach a photo of the plate or the vehicle licence")
  - a camera button (sr-only label "Take a photo", `aria-haspopup="dialog"`)
  - an ink "Find" submit button (44px tall, padding 0 24px)
- Above the bar, on Home only and while idle: pill suggestion chips (36px tall, 1px ink border, radius 9999px, surface-1, 600 weight, light shadow). The chips are: "Hybrid under ₪60,000", "Best documented automatic", "A fun manual car", "Cheapest family car".
- While thinking: a lilac pill reading "Reading the 9 live listings and their checks…" in a `role="status" aria-live="polite"` region. The 9 is the live count from the API.

### Agent conversation panel

- A left aside: sticky, full viewport height, width 30% (inner min 340px), surface-1, 1px ink right border. It slides in over 0.5s cubic-bezier(.2,.8,.2,1) and fades in.
- Header: a lilac tile, the type-label title "AGENT CONVERSATION" in agent-ink, and a 40px close button.
- Turns, as an ordered list with a 16px gap:
  - The user question is a right-aligned surface-3 bubble (radius 10 10 2 10, 15/21, 600 weight).
  - The agent answer is a lilac block (radius 3px) with the answer text, the filter chips it understood (surface-1, mono 11px, agent-ink) and a line such as "Showing 4 on the right".
  - The pending state reads "Reading the listings…".
- In split mode the chat bar docks inside the panel: left 16px, bottom 16px, width 30% − 32px.

## Screens: buying side

Every page shares the same shell: SiteHeader, then `<main>` with max-width 1420px, padding 0 40px, and an inner column with padding 24px 16px plus a gap of 24–48px. Pages with a chat bar add 160px of bottom padding so the bar never covers content.

### Home (`/`) — artboard Main

Header: signed out, Auctions current. Main padding is 40px (16px in split mode). Sections, with a 48px gap:

1. **Hero carousel "On sale now"** (`aria-roledescription="carousel"`). It bleeds 56px past the main padding and has a 1px ink bottom rule.
   - Grid 0.82fr / 1.18fr.
   - Left column (padding 28px 43px, 20px gap): eyebrow "ON SALE NOW"; h1 in hero display (68px at 1440) as "VOLKSWAGEN POLO GTI" plus the italic year at 0.82em in ink-soft; meta "56,415 km · Automatic" (mono number); a stats row with "HIGH BID" ₪45,000 (mono 600 32/40) and "TIME LEFT" 24d 20h (mono 22/40); after a line divider, the large SellerBadge and HistoryBadge.
   - Actions: the "Ask the agent" agent button (focuses the chat input) and a "Browse auctions" text button with a down arrow (scrolls to #all-auctions).
   - Right column: the photo at 2:1, linked to the listing. Bottom bar: one 24 × 2px pager dash per car (the current one signal-orange, the rest surface-3, inside 44px hit targets, `aria-current` on the current one) and prev/next round buttons (32px dark-translucent circles inside 44px targets, sr-only "Previous car" / "Next car").
2. **Two sections side by side** (grid 2 columns, 24px gap): "ENDING SOON" and "BEST DOCUMENTED". Each has an h2 (type-h2), a "See all" link in ink-muted (sr-only suffix ": Ending soon") and 3 CarCards in a 3-column grid.
3. **All auctions** (`#all-auctions`): h2 plus Filter and Sort toolbar buttons (`aria-expanded`, `aria-controls` for the filter panel and sort menu), a 4-column CarCard grid and a `role="status"` footer reading "That is every live car".
4. The ChatBar plus chips (see Agent search behaviour).

Data: "Ending soon" = live auctions sorted by time left. "Best documented" = sorted by seller level × 2 + history score. "All auctions" = every live listing.

### Closed auctions (`/closed`) — artboard ClosedAuctions

Header: Closed auctions current. An h1 "CLOSED AUCTIONS" (type-h1) with a Filter button on the same baseline. The CarCard list is capped at max-width 480px in the artboard because there is one item; use the normal 4-column grid when there are more. On closed cards the price strip shows the outcome ("No bids", or "Sold ₪X"). Footer status: "That is every closed auction". There is no chat bar.

### Find results (`/find?q=…`) — artboard Find

- Top row: the label "WHAT WE SEARCHED FOR", then removable filter chips (agent-tint fill, 1px rgba(66,48,102,.4) border, radius 2px, 15/21, with a 28px round × button labelled "Remove filter Up to ₪50,000"). Amounts use `<bdi dir="ltr">`. An underlined "Back to all auctions" text button sits at the right.
- h1 (type-h1): "4 live cars match, best first", or "1 live car matches", or "No exact match".
- Results grid: 4 columns of the boxed results CarCard. The first card is the top match. Each card ends with a why-it-matched line (15/21, ink-muted, 1px line top rule, 8px padding), for example "₪45,000 · Automatic · No red check".
- The chat bar is in results mode, with a status line above it, "Refining the results on screen". Its agent tile becomes the button "Show conversation (1 message)" with a two-bubble icon.

### Listing, live (`/listing/[id]`) — artboard Listing

Top to bottom:

1. Eyebrow "CAR FILE", then an h1 in listing display (89px at 1440, line-height 0.9) wrapped in `<bdi dir="auto">`.
2. **Gallery:** a grid with aspect-ratio 4.1, a 2px gap and columns 5fr / 1.5fr / 1.5fr over 2 rows. The first photo spans 2 rows. Each tile is a zoom-in button ("Photo 1 of 2"). An "All photos (2)" button (ink at 90%, radius 2px) sits at the bottom-right.
3. **Two-column body:** grid minmax(0,1fr) / 280px with a 48px column gap. The right column is the aside "ENDING SOON" (it spans all rows through subgrid) listing compact rows: 96 × 72 thumbnail, title, time left, and current bid or starting price (sr-only labels).
4. Left column, in order:
   - **Checks row:** a large seller disclosure button (tint #a8d4ad for level 3, a 40 × 45 shield, "Seller disclosure 3 of 3", chevron, `aria-expanded`, and sr-only text listing what was completed); a 1px divider; a car-history button (seller-tint, car icon, "Claim recorded · extent unknown", chevron); and an "i" disclosure with the tip "Get an independent inspection before you buy." Both badge buttons expand a detail panel (see the badges sheet).
   - **Auction box:** surface-1, 1px ink border, radius 5px, padding 16px 24px. A `dl` holds HIGH BID (mono 500 38/44, tabular), TIME LEFT (mono 24) and BIDS (an underlined button that opens the bid history), separated by line dividers. At the right is the CTA: "Sign in to bid" when signed out (ink, 56px tall, min-width 230px, 18px text); signed in, it becomes the bid form (see the auction sheet).
   - **The car:** a 2-column `dl` between ink rules, with line dividers on each row. Rows: Make, Model, Trim, Year, Mileage (with "(confirmed by odometer photo)" in ink-muted), Fuel, Gearbox, Colour, Current owner, Owners so far, Seller. Below it, a `<details>` "Registry details for verification" (1px line-strong border) with a source chip; inside: registered manufacturer, registered model, registry model code, plate.
   - **From the seller** (max-width 720px): an h2, a bold headline line, then body text with `white-space: pre-line`.
   - **Facts verified in documents:** a collapsible card (1px line-strong border, radius 5px, surface-1, 56px header button with an h2-style title, a count "9 documents" and a chevron).
   - **Questions and answers:** a card with a 1px ink border, radius 5px and an ink header bar (agent tile, h2, "3 of 9 questions" in surface-3 text). Each item shows "Asked by tomer232, 13/12/2026, 13:26", the question bubble, then one of two answers:
     - an agent answer (lilac block, eyebrow "ANSWERED FROM THIS LISTING'S SOURCES" in agent-ink, body text, and a source-count chip)
     - a not-answerable note (surface-2 block with a 3px ink start border, for example "The listing's documents don't answer this. The question was sent to the seller. A document that would answer it: vehicle licence.")
     - Footer: an outline button "Show 3 more questions".
5. **Source chip** (`.src`): an 18px ink square holding the count. Hovering or focusing it opens a 300px popover (surface-1, ink border, radius 5px, shadow-float, agent-ink text) showing "N SOURCES", a quoted fact with a 2px agent-ink start rule, its origin ("Vehicle licence, page 1" / "Stated by the seller" / "Ministry of Transport registry, data as of 07/12/2026") and "Show all N".
6. **Chat bar, listing variant:** 760px wide, with no chips, attach or camera. Placeholder and label "Ask about this car", submit button "Ask". Questions post to this listing's Q&A.

Answers and questions keep their own language: wrap them in `dir="auto"` and render Hebrew right to left inside the English page.

### Listing, closed — artboard Listing-Closed

The same layout as the live listing, with these differences:

- History badge: green, "No adverse findings in the period checked", with a "!" dot and an extra "Has a notice" marker.
- Under the checks: a disclaimer paragraph, "These checks do not replace an independent inspection before you buy. Not checked: document authenticity, annual-test defects, and accidents repaired without an insurance claim."
- Auction box: STARTING PRICE ₪23,500 and BIDS 0, with the outcome line "Not sold: there were no bids." There is no time left and no CTA.
- The car gains the rows Drive and Original use.
- A new **"About the 2018 Kia NIRO in Israel"** block (the model claim level) titled "Figures for all cars of this model and year, not specific to this car", with a source chip. It shows: Cars in the registry 4,523; Recall campaigns 1; Median mileage at the last annual test 151,632 km; Started as leasing or rental 52%; Median number of owners 2.
- Q&A shows "2 of 2 questions" with no "show more". There is **no chat bar** (questions are closed).

## Screens: selling, account and system pages

All of these use the shared shell. Form pages use a 720px reading column. Fields follow the Foundations focus and label rules: Barlow 600 14/20 labels, 44px inputs on surface-1 with a 1px line-strong border and radius 3px, and hints in type-body-sm ink-muted linked with `aria-describedby`.

### Sell a car, form (`/sell`) — artboard Sell

Header: signed in, "Sell a car" current. h1 "SELL A CAR", then a 720px column:

1. **Plate lookup:** a "Plate number" input (`id=plate`) with the hint "7 or 8 digits. Dashes and spaces are fine." and an outline "Look up" button. A `role="status"` line reads "Found in the Ministry of Transport registry."
2. **From the registry** (h2, a surface-1 panel, `role="region"`): a 3-column `dl` of Make and model, Year, Fuel, Gearbox and Colour, then "Registry data as of 07/12/2026".
3. **About the listing** (h2):
   - Current mileage (km), number. Hint: "The registry's reading at the last annual test, on 05/08/2026: 56,415 km. The mileage cannot be lower." Validate min = the registry value.
   - Starting price (NIS), number.
   - Reserve price (NIS), optional. Hint: "The car is not sold below this price. Buyers only see whether it was reached."
   - Auction length, a select: 10 minutes, 1 hour, 24 hours, 7 days, 30 days, Pick an end time.
4. **Title and description** (h3). Intro: "They are written for you in Hebrew and English, from the registry's details and your mileage. You can change either language."
   - A "Write again" outline button.
   - English / Hebrew tabs (`role="tablist"`; the selected tab has a 2px ink underline, the other is ink-muted).
   - Title input with the hint "5 to 120 characters." and an optional Description textarea.
   - Note: "A language left empty gets the other language's text."
5. Primary submit: **"Create draft"**.

### Sell your car, chat (`/sell/chat`) — artboard SellChat

h1 "SELL YOUR CAR" and the intro "Type the plate number, or attach a photo of the plate or of the vehicle licence. A few questions after that, your draft is ready." A `role="log"` region labelled "Selling your car" holds the turns:

- User turns are right-aligned surface-3 bubbles ("I want to sell my Volkswagen Polo, plate 28364802").
- Agent turns have a 3px agent-lilac start border and 16px padding. They contain the same From-the-registry panel, the registry odometer note ("At the last annual test, on 05/08/2026, the registry read 56,415 km.") and what is still needed ("Still needed: the current mileage in km, the starting price in NIS, and the auction length. You can also give a reserve price: the car is not sold below it.").
- Quick-reply group (`role="group"`, 5 columns): 10 minutes, 1 hour, 24 hours, 7 days, 30 days.
- Composer: the chat-bar shape with a lilac tile, a hidden label "Your answer about the car", placeholder "Your answer", attach, camera, and "Send".
- When every field is collected, the flow creates the draft and goes to the seller's listing.

### Seller's listing, draft (`/my/listings/[id]`) — artboard SellerListing

- An h1 with the listing title plus a "DRAFT" status pill.
- Status card (`role="status"`): an h2 "Your listing is saved as a draft" and "Buyers cannot see it yet." Under the h3 "Before it goes live" is a checklist: "At least one photo" with a "REQUIRED" pill (padding 0 4px), then "Send for checks".
- **Photos** (h2). Hint: "JPG or PNG, up to 5 MB each, at most 8. The first photo is the cover." Thumbnails (max 240px) each have a "Delete" button (`aria-label="Delete Photo 1"`); a file-name tile shows a file without a preview. Then an "Add photos" outline button.
- **Documents** (h2). Hint: "Documents can be PDF, JPG or PNG files of up to 10 MB, and a PDF can have up to 20 pages. Only you see file names." File rows on surface-2 show the name, a status line ("File saved. It will be checked when you send the listing for checks." / "Uploading file") and Delete. Then "Add documents".
- Privacy note: "Files are read by an AI model (Claude on AWS Bedrock). Private details are never shown to buyers."
- Primary: **"Send for checks"**, disabled until the checklist is met.

### Sign in (`/signin`) and Create an account (`/signup`)

- Layout: grid minmax(0, 440px) / 1fr. The left column is the form; the right is a giant decorative wordmark (`role="img" aria-label="TurboBid"`, Barlow Condensed 800 italic, 230px, -0.05em, ink with "Bid" in brand). Hide the wordmark under 768px.
- Sign in: Email, Password, a primary "Sign in" button, then "New here? Create an account".
- Create an account:
  - Email, with the hint "We'll send a confirmation email from AWS Notifications. Click its link once to get TurboBid emails."
  - Display name, with the hint "Other people see only this name."
  - Password, with the hint "At least 8 characters."
  - A primary "Create account" button, then "Already have an account? Sign in".
- Fields sit in `role="group"` blocks. Errors use flag colours (see the auth sheet).

### My bids (`/my/bids`) — artboard MyBids

h1 "MY BIDS" and a 960px list. Each row is an `article` with a 16px gap, a 1px ink top rule and 16px vertical padding:

- On the left, a 176px 4:3 photo.
- On the right: the title (card-title, `dir="auto"`) with the bid-standing pill (Winning / Outbid / Won / Lost), the meta line, then SellerBadge and HistoryBadge.
- A 4-column `dl` with a line top rule:
  - Live auctions: Current bid, Your bid, Bid placed, Time left.
  - Ended auctions: Final price, Your bid, Bid placed, Ended.
- Outbid rows add a primary "Bid again" button (`aria-label="Bid again on <car>"`).

### My listings (`/my/listings`) — artboard MyListings

h1 "MY LISTINGS" and a 960px list. Rows are like My bids, with:

- A status pill: Live, Check failed, Draft, Checking or Closed.
- Meta "Plate 7240063 · N km · Manual".
- A 3-column `dl`: Current bid (or "No bids yet"), Bids, and Time left (or "Not live" / "Not published"). A draft shows "Checks not ready" instead.
- An outline "Delete" button (`aria-label="Delete <car>"`) that opens the destructive confirm dialog.

Below the list is the section **"Questions waiting for your reply"** (h2, 720px). Each item shows "Asked by Noa Cohen, 12/12/2026, 19:40", the question bubble, and the note "This listing's documents do not answer this. The question was sent to the seller." Then a "Your reply" textarea with the hint "Buyers see it as your statement, not verified. Up to 1,000 characters.", a primary "Publish reply" button and an outline "Remove" button.

### Notifications (`/notifications`) — artboard Notifications

h1 "NOTIFICATIONS" and a 720px list (8px gap). Each item is a full-width expandable button (`aria-expanded`) with a 1px ink top rule.

- Left: the event in bold followed by the car in `<bdi>`, for example "**You were outbid** on Renault CAPTUR…".
- Right: a `<time>` in mono ("13/12/2026, 14:52"), an "UNREAD" pill when unread, and a chevron.
- Event types: You were outbid, Your question was answered, Listing updated, You won the auction, Auction ended without a sale.
- The header bell count equals the number of unread items.

### Page not found (404) — artboard NotFound

Centred at max-width 480px: the eyebrow "404" (with the signal bar), an h1 "PAGE NOT FOUND" at 115px with line-height 0.86 and -0.035em, the text "There is no page at this address." and a primary link button "Back to all cars" (48px tall).

## Agent search behaviour

Home has three modes — **home → results → split** — and the chat bar drives them. The canvas uses a keyword parser over demo cars to fake the agent. In production, call the real search agent endpoint and render what it returns in the same shapes.

| Mode | When | What shows |
| --- | --- | --- |
| home | First load, or after "Back to all auctions" | Hero, sections, all auctions. Chips above the centred chat bar |
| home + thinking | The first question has been sent | Chips hidden; lilac "Reading the N live listings and their checks…" pill; `aria-busy="true"` on the form |
| results | The first answer has arrived | Results view in place of the home sections; the chat bar's agent tile becomes "Show the conversation"; main column 4 results wide |
| split | A follow-up question, or "Show the conversation" | Left agent panel open (30%); results go 3 wide; main padding 16px; the chat bar docks bottom-left inside the panel |

Transitions: from home, the first question stays in home mode while thinking, then lands on results. Any later question opens split mode at once, and its turn shows "Reading the listings…" until it is answered. Closing the panel goes back to results. "Back to all auctions" clears every turn and returns to home. All moves animate over 0.5s cubic-bezier(.2,.8,.2,1). Respect `prefers-reduced-motion`.

**Results view:**

- "WHAT WE SEARCHED FOR" chips (the filters the agent understood)
- an outline "Back to all auctions" button
- an h1: "N live cars match, best first", "1 live car matches" or "No exact match"
- the agent answer line with a 24px lilac tile, agent-ink 17/25, max-width 880px
- the results grid

**Answer content rules (the agent's contract, also used by the demo):**

- Name the best fit with its price and time left: "4 live cars match. Best fit: Volkswagen POLO GTI 2020, ₪45,000, 24d 20h left."
- Warn when the top car's history check is red: "Careful: its car check flags a mileage reversal, so open its checks before you bid."
- Praise level-3 sellers ("Its seller disclosed everything (level 3).") and warn on level 0–1 ("Its seller disclosure is thin (level 1), so ask questions first.").
- Add "It ends soon." when under about 50 hours are left.
- No match: "No live car matches all of that. Try loosening one part, for example the price."
- Not understood: list what the agent understands (price, gearbox, hybrid or electric, family or sporty, makes, "best documented", "cheapest", "newest", "ending soon"). Show no results.
- Default ranking = seller level × 2 + history score (clear +3, claim +1, partial +1, reversal −3). The top result gets the top-pick style.
- Hebrew input must work, for example עד, אוטומט, היברידי, משפח.

The chips send their label as the question. Attach and camera start the plate or licence photo flow (a dialog). The listing page's chat bar posts to that listing's Q&A rather than to search.

## Responsive and accessibility rules

Three reference sizes: desktop 1440 (artboard Main), laptop 1440 × 900 (artboard LaptopHome: the same page in a browser frame with a visible area of 1440 × 824, so the hero and chat bar must both fit above the fold), and phone 390 × 844 (artboards HomePhone and HomePhoneChat).

### Phone, under 768px (the HomePhone artboard)

- **Header:** 56px tall with a 1px ink rule. It holds the 32px wordmark (the wheel is hidden under 375px), a "Sign in" link (40px) and a 44px "Menu" button that opens the nav (Auctions, Sell a car, Closed auctions, עברית, account).
- **Hero:** stacked, with the eyebrow "ON SALE NOW" (a 28 × 4 signal bar) and a "1 / 5" counter. The photo is full width. The h1 is 34px with line-height 0.95. The price strip, meta and badges sit below it.
- **Ending soon:** a horizontal scroll row of 168px-wide cards (`overflow-x: auto`).
- **All auctions:** a 2-column grid. Card titles are 17–19px. Filter and Sort buttons are 36px.
- **Chips:** one horizontal scroll row above the composer, 34px tall.
- **Composer:** pinned to the bottom, 52px tall, radius 10px. It holds a 34px lilac tile, the input (placeholder and label "Describe the car you need"), a camera button ("Take a photo of the plate") and an icon-only "Find" button.
- **Agent answer = bottom sheet** (`aria-label="Agent answer"`): max-height 560px, top radius 12px, over a dimmed backdrop that closes it on tap.
  - It shows "You asked:" with the question, a 40px "Close the answer" button, the thinking line, the answer, and the "Understood as" chip list.
  - Then compact match rows: a 48px-tall thumbnail, title, time left · price, meta and badges; the first is marked "Top match".
  - It ends with a "See all N" link to the full results.

### Tablet and narrow desktop (not drawn on the canvas; recommended)

- The Home side-by-side sections stack below 1024px.
- Card grids step 4 → 3 → 2 columns.
- The listing's 280px aside drops below the main column under 1024px.
- The gallery becomes a single swipeable photo with a count under 768px.
- The auction box `dl` wraps, and the CTA goes full width.
- Auth hides the giant wordmark.
- Split mode becomes a full-screen panel under 1024px.

### Accessibility (blocking for done)

- Use real elements: `button`, `a href`, `label` plus `input`. Never put click handlers on a `div`.
- Icon-only buttons need an `aria-label`. Decorative SVGs get `aria-hidden="true"`.
- Touch targets are at least 44 × 44 (pager dots and round buttons keep 44px hit areas around small visuals).
- Contrast: text at least 4.5:1, large text and UI borders at least 3:1. All token pairs above pass; keep them.
- Use the focus ring everywhere (3px #7653c9, offset 2px). Never remove outlines.
- Colour is never the only signal: every badge and pill carries a word and an icon.
- Live regions: the search status `role="status" aria-live="polite"`, the end-of-list footers `role="status"`, and the sell chat `role="log"`.
- Bidi:
  - Wrap user and listing text in `dir="auto"` or `<bdi>`.
  - Wrap amounts, plates and dates in `dir="ltr"` with `unicode-bidi: isolate` and tabular digits.
  - The עברית switch flips the page to `dir="rtl"` with Heebo first, mirrored layout, and Heebo replacing every condensed headline and mono label.
- Formats: dates DD/MM/YYYY, times 24-hour, money ₪ with thousands commas, km with commas.
- Reduced motion turns off the wheel spin, the smoke puff, and the panel and sheet slides.

## Implementation todo list

Work top to bottom. Each phase is one commit. Tick items as they land.

### Phase 0 — Prepare

- [ ] Create the branch `feat/ui-photo-finish`. Run the app locally and screenshot every current route at 1440, 1440 × 900 and 390 as the "before" set.
- [ ] Map each route in the app to its artboard (Source of truth table). List any artboard with no route, and any route with no artboard, in the PR description.
- [ ] Open every component sheet on the canvas and note the states each shared component needs.

### Phase 1 — Tokens and base

- [ ] Put every colour, radius, shadow and the focus colour from Design tokens into `globals.css` `:root` and the Tailwind `@theme`. Remap the shadcn variables as listed.
- [ ] Load Barlow, Barlow Condensed, IBM Plex Mono and Heebo through `next/font` with `display: swap`. Add type utilities: `type-display`, `type-h1`, `type-h2`, `type-body`, `type-body-sm`, `type-label`, `type-price`, `type-data`.
- [ ] Set the body default (Barlow 17/25, surface-0, ink), link styles, `::selection`, the global `:focus-visible` ring and the reduced-motion guard.
- [ ] Grep for hard-coded hex values and fonts in components, and replace each with a token.

### Phase 2 — Primitives (shadcn, restyled)

- [ ] Button: variants primary (ink), outline, toolbar, agent, link, destructive; sizes 40/44/48/56; 3px radius.
- [ ] Input, Textarea, Select, Label and field hint/error, with 44px height and the focus rules.
- [ ] Badge (the mono pill) with every variant in Pills and badges, plus Tabs (2px underline), Dialog (8px radius, 45% ink overlay), Popover and Menu (surface-1, ink border, shadow-float), Details/Accordion.
- [ ] Match the UI primitives sheet state by state (hover, focus, disabled, error).

### Phase 3 — Shared components

- [ ] SiteHeader with the signed-in/out variants, the current-nav prop, the bell count, the account menu, the language switch, the phone header and the Menu sheet.
- [ ] Wordmark: the wheel SVG plus text, three sizes, and the load and spin motion.
- [ ] Eyebrow label, SellerBadge (small pill and large hero), HistoryBadge (small and large, with the "!" dot), SourceChip with popover.
- [ ] CarCard in its variants: grid, results (boxed, top match), compact row (listing aside), and closed (outcome strip).
- [ ] ChatBar in its variants: home (chips), results (conversation button), split (docked), listing ("Ask about this car" / "Ask"), sell-chat composer, and phone (52px).
- [ ] AgentPanel (split-mode aside) and AgentSheet (phone bottom sheet).
- [ ] Empty, loading (surface-2 skeletons, 5px radius) and error states for each, from the sheets.

### Phase 4 — Buying screens

- [ ] Home: hero carousel, Ending soon, Best documented, All auctions with Filter and Sort, footer status.
- [ ] Home agent modes: home → thinking → results → split, wired to the real search endpoint, following Agent search behaviour.
- [ ] Find results page (`?q=`): removable chips, h1 copy rules, top match, why-it-matched line.
- [ ] Closed auctions: list and outcome strips.
- [ ] Listing, live: title, gallery and lightbox, checks row with expandable panels, auction box and bid flow, The car, registry details, From the seller, Facts verified in documents, Q&A, Ending soon aside, listing chat bar.
- [ ] Listing, closed: outcome line, disclaimer, model-figures block, no chat bar.

### Phase 5 — Selling screens

- [ ] Sell a car form: plate lookup, registry panel, mileage minimum check, reserve hint, auction length, bilingual title and description tabs with "Write again", "Create draft".
- [ ] Sell your car (chat): log, registry panel in the agent turns, quick replies, composer with attach and camera, hand-off to the draft.
- [ ] Seller's listing (draft): status card and checklist, photo uploads (5 MB, max 8, first is cover), document uploads (10 MB, PDF up to 20 pages), upload states, AI privacy note, "Send for checks" gating.

### Phase 6 — Account and system screens

- [ ] Sign in and Create an account: two-column layout with the giant wordmark, hints, errors.
- [ ] My bids: rows, standing pills, live and ended `dl` variants, "Bid again".
- [ ] My listings: status pills, `dl` variants, Delete with a confirm dialog, "Questions waiting for your reply" with Publish reply and Remove.
- [ ] Notifications: expandable rows, Unread pill, five event types, bell count sync.
- [ ] 404 page.

### Phase 7 — Responsive, RTL, polish

- [ ] Phone layouts per HomePhone, and the narrow-width rules on every page.
- [ ] Laptop check: at 1440 × 824 visible, the hero and chat bar both fit without scrolling.
- [ ] Hebrew (RTL) pass on every screen: mirrored layout, Heebo headlines and labels, isolated numbers.
- [ ] Accessibility pass (Responsive and accessibility rules): keyboard-only walkthrough, axe with no serious issues, screen-reader labels.
- [ ] Replace demo data with API data everywhere. Where a value is missing (for example the `[KM]` placeholders on My bids and My listings), show "—" and list it in the PR.

### Phase 8 — Verify and hand over

- [ ] Take the "after" screenshots at the three sizes, set beside each artboard.
- [ ] Run every Acceptance check and fix what fails.
- [ ] Open the PR with the screenshots, the route-to-artboard map, data gaps and open questions.

## Acceptance checks

The build is done when every check below passes.

- [ ] **Visual match:** each of the 14 screen artboards matches its route at 1440 width within 4px on spacing and with exact token colours and type styles. Each phone screen matches HomePhone's patterns at 390.
- [ ] **One source of tokens:** no hex colour or font-family appears outside the tokens file (grep proves it).
- [ ] **Shared components:** the header, CarCard, SellerBadge, HistoryBadge, ChatBar and SourceChip each exist once and are imported everywhere.
- [ ] **Agent flow:** a chip on Home shows the thinking pill, then results with a top match. A second question opens split mode. Close returns to results. "Back to all auctions" resets. A red-history top car shows the warning sentence.
- [ ] **Listing:** the badge buttons expand their panels, source chips open popovers by hover and by keyboard, Q&A "show more" works, and the listing chat bar posts a question.
- [ ] **Selling:** a mileage below the registry reading is blocked with a flag error, "Create draft" lands on the draft page, and "Send for checks" stays disabled without a photo.
- [ ] **Account:** the standing pills, status pills, Delete confirm, reply publishing and unread count all match the data.
- [ ] **Laptop fold:** at 1440 × 824 the hero, its actions and the chat bar are all visible without scrolling.
- [ ] **RTL:** every screen in Hebrew is mirrored, uses Heebo, and has no broken number or plate order.
- [ ] **Accessibility:** axe shows 0 serious or critical issues, every control is reachable and visible by keyboard, and every target is at least 44px.
- [ ] **No invented data:** demo cars, names and figures from the canvas do not appear in production code paths.

## Open questions for the owner

- The routes in this spec (`/find`, `/closed`, `/sell/chat`, `/my/…`) are names for the screens. Keep the app's existing paths where they differ.
- The tablet breakpoints (1024px) and the RTL mirroring of each screen are not drawn on the canvas. Confirm them, or draw them before the build.
- My bids and My listings show `[KM]` where the design had no mileage. Confirm the API returns it.
