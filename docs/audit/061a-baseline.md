# 061A · Route and canvas baseline

[061A spec](../specs/061/A-baseline.md) · [061 overrides](../specs/061/README.md) · [UI handoff](../specs/060-ui-photo-finish.md) · [Queue](../next-steps.md)

Design evidence only. No product code, live site, AWS or external writes. Israel time, 13 December 2026.

**Reviewed baseline.** Source commit `a070bbc`. All 186 PNGs matched the manifest, expected dimensions and complete state × language × size grid. The combined SHA-256 in filename order is `79213d620d8a82100586b85f1250491ca75f8da6168e362a306d469733be8853`. A second local copy is under `~/.t3/scratch/turbobid-061a-a070bbc/` with the two harness files, log, manifest and six additional unstubbed notifications captures. Restore the harness under `web/visual-output/` before rerunning so its relative imports resolve. No binary is part of this commit.

| Item | Value |
|---|---|
| Code baseline | `a8b267d` (main, #296 merged). Planning packet `2f0edda`. Captured from this checkout's HEAD `2f0edda`, whose web code equals `a8b267d` |
| Canvas | "TurboBid UI, every screen and component", version **`1797170213-00af`**, `canvas.json` created 2026-12-13T12:40Z. The two links in the handoff and the 061 README (`claude.ai/artifact/Es285xChbzyo2cfP22aoaj` and `claude.ai/code/artifact/7042aec1-…`) resolve to the **same artifact** (slug `7042aec1-448c-4ea8-9393-c55d90d42374`). Read-only |
| Design system on canvas | TurboBid DS `1796919389-1034`, copied 12:27Z. Its `ds/turbobid/tokens.json` holds the superseded light/dark columns; per the handoff, build from Paper |
| Data | `web/e2e/mock-api.mjs` and `web/test/fixtures.mjs` only: made-up cars, `example.test` accounts, every photo a 1×1 grey PNG. One in-browser stub for notifications (see Gaps G-14) |
| Build | `LISTING_API_URL=http://127.0.0.1:4621 npm run build`, Next 16.5.0, green |
| Servers | App 3621, mock API 4621 (reserved for this task), stopped after capture |

## U0.1 · Before views

**186 PNGs = 31 states × 2 locales (he, en) × 3 sizes**, all passed (one headless-shell crash on `seller-checking he 1440` rerun green).

| Size | Viewport | Capture |
|---|---|---|
| `1440` | 1440 × 900 | full page |
| `1440x824` | 1440 × 824 (the 1440 × 900 laptop's visible area) | viewport only, the fold check |
| `390` | 390 × 844 | full page |

- **Original location (local, gitignored)** in the capture checkout under `web/visual-output/061a-before/<state>-<locale>-<size>.png`, 15 MB. Hashes in `web/visual-output/061a-before.sha256`.
- The first unstubbed notifications run is kept apart in `web/visual-output/061a-before-unstubbed/` as evidence for G-14.
- **Harness** in `web/visual-output/061a-harness/` (Playwright config + spec, gitignored). Build as above, then run `npx playwright test --config playwright.config.ts` from that folder. `STATES=a,b` limits it. The appendix lists the states.
- Full-page phone shots show the fixed chat bar where the viewport sat at capture, part-way down the page. That is a capture artifact, not a layout bug. Clocks under 24 h are zeroed (`00:00:00`) so runs compare.

## U0.2 · Route ↔ board map

Every app route is localized under `/[locale]` (`he` default, `en`). Board sizes are from `canvas.json`.

### Screens

| Board (w × h) | Route in app | Captured states | Status at cutover |
|---|---|---|---|
| Main 1440 × 2540 (interactive) | `/` | `home`, `home-signed-in`, `home-empty`, `home-rank-failed`, `home-seven-live` | Route |
| LaptopHome 1440 × 900 (interactive) | `/` at 1440 × 824 | every `*-1440x824` | Route, fold check |
| HomePhone 390 × 844 (interactive) | `/` at 390 | every `*-390` | Route |
| HomePhoneChat 390 × 844 (interactive) | `/` at 390 after a search | `find-*-390` | Route state. App uses a single-pane toggle, not a bottom sheet (see D-6) |
| ClosedAuctions 1440 × 790 | `/?status=closed` (no `/closed`) | `closed-auctions` | Route, existing path kept |
| Find 1440 × 980 | `/` results mode (no `/find`) | `find-results`, `find-show-more`, `find-zero`, `find-clarification`, `find-rate-limited`, `find-split` | Route state, existing path kept |
| Listing 1440 × 2662 | `/listings/[id]` live | `listing-live`, `listing-live-signed-in`, `listing-live-owner`, `listing-ask-pinned` | Route |
| Listing-Closed 1440 × 2668 | `/listings/[id]` closed | `listing-closed` | Route |
| SellChat 1440 × 900 | `/` sell view inside the home chat (no `/sell/chat`) | `sell-chat-signed-out`, `sell-chat-plate` | **Primary selling flow** (ADR 013) |
| Sell 1440 × 1600 | `/sell` (plate form) | `sell-form-legacy` | **Compatibility only.** No Sell tab, no standalone form build at cutover. Board reused for field styling, preview edits and legacy recovery (061 README) |
| SellerListing 1440 × 1320 | `/sell/[id]` (not `/my/listings/[id]`) | `seller-draft`, `seller-checking`, `seller-check-failed`, `seller-live` | Route. Canvas draws draft only |
| SignIn 1440 × 700 | `/sign-in` | `sign-in` | Route |
| SignUp 1440 × 750 | `/sign-up` | `sign-up` | Route |
| MyBids 1440 × 700 | `/me/bids` | `my-bids` | Route |
| MyListings 1440 × 1530 | `/me/listings` (+ awaiting replies) | `my-listings` | Route |
| Notifications 1440 × 735 | `/me/notifications` | `notifications` (stubbed) | Route |
| NotFound 1440 × 470 | `[locale]/not-found` via `[...unknown]` | `not-found` | Route |

The 17 entries above are screen boards. The app has ten localized page files including the unknown-path handler. The not-found view renders through that handler. Find, SellChat, ClosedAuctions and HomePhoneChat are home states. The existing Sell page is a compatibility path at cutover.

### Component boards → code

| Board (w × h) | Shared code today (`web/src/components/…`) | Captured in |
|---|---|---|
| SiteHeader 1440 × 69 | `header/SiteHeader`, `MainNav`, `HomeLink`, `HeaderWheel`, `LanguageSwitch`, `NotificationBell`, `AccountMenu`, `SignedInMenu` | every state; `account-menu-open` |
| Foundations 1440 × 4960 | `app/globals.css`, generated `styles/tokens.css` (`scripts/build-tokens.mjs` from `docs/design/tokens.json`), `app/fonts.ts` | n/a, token sheet |
| Sheet-UI-Primitives 1440 × 7000 | `ui/*` (accordion, alert, badge, button, card, collapsible, dialog, direction, dropdown-menu, field, input, label, native-select, popover, select, separator, skeleton, table, tabs, textarea) | throughout |
| Sheet-Header-Home-Find 1440 × 10220 | `home/*` (Masthead, HomeSearch, AuctionList, FilterPanel, SortMenu, SectionHeading, SeeAllLink, EmptyNotice, SearchResults), `find/*`, `chat/*` (ChatBar, AttachButtons, CameraButton), `conversation/*` | home, find |
| Sheet-Cards 1440 × 3590 | `card/*` (ListingCard, CompactCard, CarSummary, CardBadges, PricePill) | home, find, listing aside |
| Sheet-Listing 1440 × 5820 | `listing/*` (Gallery, PhotoViewer, CarFacts, DocumentFacts, GroupedDocumentFacts, EndingSoon, ModelStatsPanel, Mileage), `PhotoCollage` | listing |
| Sheet-Auction 1440 × 4780 | `auction/*` (PriceBar, BidForm, BidHistory, AuctionOutcome, useLiveListing) | listing live/closed/signed-in |
| Sheet-Badges 1440 × 7520 | `badges/*` (BadgeRow, ShieldMark, CarMark, NoticeMark, BadgeReasons, ReasonSources, HistoryCoverage) | home, listing, account |
| Sheet-Questions 1440 × 13800 | `questions/*` (CarQuestions, AskBar, QuestionsSection, AnswerCard, CitationQuote, SellerReply, ReplyForm, AwaitingReplies, …), `conversation/*` | listing, `listing-ask-pinned`, my-listings |
| Sheet-Sell 1440 × 11900 | `sell-chat/*` (SellChat, ChatLines, DraftValues, SellSummary, OwnListing, ChatListingFiles), `sell/*` (PlateLookup, ListingForm, ListingText, DurationField, RegistryCarCard) | sell-chat, sell-form-legacy |
| Sheet-Seller 1440 × 10000 | `seller/*` (SellerListingView, StatusPill, PhotoUploads, DocumentUploads, SubmitListing, CheckProgress, CheckFailed, BadgeActions, MileageEditor, Nudges, DocumentConsent) | seller-* |
| Sheet-Auth-Me-Errors 1440 × 10150 | `auth/*`, `me/*` (MyBids, MyListings, MyNotifications, ItemRow, DeleteListing), `notifications/*`, `errors/ProblemMessage` | sign-in/up, me, not-found, rank-failed |

Component sheets were **not opened state by state**: no rendered canvas view here, only source HTML. Their per-state visual sign-off is **unverified** and stays with 061C/D/I.

### States present in app, missing from canvas

Recorded so 061D–G style them rather than drop them. Captured unless marked.

- **Account:** signed-in home and header with bell + account menu (`home-signed-in`, `account-menu-open`); owner viewing own live listing (`listing-live-owner`).
- **Guest private questions and signed private auction snapshots** were not captured. Guest preview requires Demo D. Existing signed auction answers need separate capture.
- **Live banners** (Demo H): not built at `a8b267d`. No route state to capture.
- **Gallery review / photo viewer:** `listing/PhotoViewer` and the pre-upload review dialog (AC-18) exist; not opened in this run. Unverified.
- **Seller recovery:** `seller-checking`, `seller-check-failed`, `seller-live` captured; the canvas draws draft only. Private save / resume / explicit publish (059F–I) not built yet.
- **Closed pages:** `listing-closed`, `closed-auctions` captured.
- **Search states:** valid zero, clarification choice, rate-limit card, Show more (`find-show-more`, 7 live), split conversation, car-pinned Ask (059C). Canvas has only results + split.
- **Errors:** rank list failure (`home-rank-failed`), empty home (`home-empty`). Network/offline card not captured.

### Intentional differences from the canvas (product contracts win)

| ID | Canvas | Keep | Authority |
|---|---|---|---|
| D-1 | Nav "Auctions · **Sell a car** · Closed auctions"; `/sell` form | **Remove the Sell tab at cutover**; sell starts in chat with the short plate hint. Today's header still shows "Sell a car" in every capture | 061 README, ADR 013 |
| D-2 | `Create draft` → draft page | Acknowledged private save, resume, explicit publish (059I) | 061 README |
| D-3 | Ranking = seller × 2 + history score; demo cars | Server ranking only, ≤7 ranked live cars, real count | 061 README, 059B |
| D-4 | Refusal replaces results with "No exact match" | Unclear follow-up keeps previous valid results; zero only for a valid empty query | 061 README, E16 |
| D-5 | Routes `/find`, `/closed`, `/sell/chat`, `/my/…` | Existing paths (table above) | Handoff open question 1 |
| D-6 | Phone answer is a bottom sheet; split = 30 % aside | Split from **1200 px**, single-pane toggle below (059C); 1024 only for ordinary grids/sidebars | 061 README |
| D-7 | Header 69 px board | 76 px + 1 px rule desktop, 56 px + rule phone | 061 README |
| D-8 | `[KM]` placeholders in My bids / My listings | Mileage from `MyBidOut.listing.mileage` / `SellerListingOut.mileage`; absent → em dash; zero stays zero | 061 README |
| D-9 | Hero carousel of 5 | 059B ranked carousel (≤7) | 059B |
| D-10 | Invented names/figures (e.g. "tomer232", "Noa Cohen", Kia Niro registry figures) | Never ported | Handoff "no invented data" |

## Design gaps against the canvas (observed in captures)

For 061B–H to close. Observed, not diagnosed.

| ID | Where | Observed today | Canvas / override | Owner |
|---|---|---|---|---|
| G-1 | Header, all | "Sell a car" tab present | Removed at cutover (D-1) | 061D, at I cutover |
| G-2 | Header < 768 | `min-h-15.5` = 62 px | 56 px + 1 px rule | 061D/H |
| G-3 | Home idle | No suggestion chips above the bar | 4 chips (labels must come from product copy, not the canvas demo) | 061E |
| G-4 | Home 390 | Ending soon and Best documented stack vertically; All auctions 1 column | 168 px horizontal row; 2-column grid | 061E/H |
| G-5 | Laptop 1440 × 824 | Hero, actions and chat bar fit above the fold (EN and HE) | Same. **Passes now**; keep | 061H |
| G-6 | Sell chat 1440 × 824 | The fixed composer and fade obscure duration buttons in both locales at capture. Reachability after scrolling is unverified. | Keep the active question and duration choices clear of the composer and keyboard. | 059I, retest 061F |
| G-7 | Sell chat | Nav shows "Auctions" current while selling | Neither auction link is current in seller mode. Restore the correct current link on exit. | 059I, retest 061F |
| G-8 | My bids | Title, pill and highest bid only. No photo, meta, badges or 4-column `dl` | MyBids board | 061G |
| G-9 | My listings | Plate, badge colour pills, Delete. No photo, mileage, 3-column `dl` | MyListings board, D-8 | 061G |
| G-10 | Account pages | Column `max-w-reading` (720 px) | 960 px lists, 720 px forms | 061G |
| G-11 | Badges on cards | "Seller"/"Car" with shield/car outline, no level number or label | SellerBadge "Seller N" and HistoryBadge label pills | 061D |
| G-12 | Find results | Results card shows why-line; split conversation shows turns as plain text, no lilac answer block | Lilac answer block with understood chips | 061D/E |
| G-13 | Find clarification | Bare question + outline "Budget" button | No board; needs a state on the Find sheet | 061E |
| G-14 | `/me/notifications` | The shared mock returns a user profile for the notifications request. The page expects a list. The browser stub restores the intended page. | Match the real route in the shared mock and exercise the localized error state. | 061G, retest L/M |
| G-15 | Listing aside | "Ending soon" aside present from 1000 px (`lg:`); canvas 1024 | 1024 tablet rule | 061E/H |
| G-16 | `globals.css` breakpoints | `md` 700, `lg` 1000, `xl` 1200 (also xs 480, sm 600). Phone header/menu switches at 700 | Phone below **768**, grids/sidebars at **1024**, split at 1200 (1200 already matches) | 061H U7.1b owns the change and boundary tests after route styling. 061B kept layout unchanged. |

**G-14 trace at a8b267d.** `web/e2e/mock-api.mjs:1123–1132` falls through to the profile response with HTTP 200. `web/src/components/me/MyNotifications.tsx:193` reads `loaded.items.length` but the profile has no items. The existing browser interception at `web/e2e/notifications.spec.ts:34` masks this. The service has real handlers at `services/listing/src/listing/notifications.py:159,201,217`. These captures establish a mock defect only.

## U0.3 · Prototype MX-5 refinement (hand-off to E16)

**Source:** canvas board `project/Main.dc.html`, version `1797170213-00af`, sha256 `e0afb16c…dd9e33c`, script `understand(raw)` over the in-file `CARS` array (9 demo cars incl. `Mazda MX 5 S 2008`, Manual, tags sport/convertible). Reproduced by extracting `CARS`…`understand` verbatim into Node, unchanged. No app, mock or backend involved.

| Turn | Prototype filters | Prototype list | Prototype answer |
|---|---|---|---|
| "A fun manual car" | gearbox: manual, type: sporty | MX 5 S 2008, i20N | "2 live cars match. Best fit: Mazda MX 5 S 2008…" |
| then "2 seats" | none | **empty** | "I could not turn that into a search in this demo…" → heading "No exact match" |
| "רכב ספורטיבי ידני" | manual, sporty | MX 5, i20N | same as EN |
| then "2 מושבים" | none | **empty** | refusal |
| "A fun manual car 2 seats" (one line) | manual, sporty | MX 5, i20N | seats ignored |
| "at least 2 seats" | none | empty | refusal |

Why the prototype misses, all in the prototype itself:

1. Each turn is parsed **alone**: `ask()` calls `understand(v)` on the new text only. No earlier turn is carried.
2. The vocabulary has **no seats**; "2 seats" matches nothing, so `f` is empty and the refusal branch runs.
3. A refusal returns `list: []`, and `renderVals` shows the **last turn's** list, so the earlier valid results disappear. This contradicts D-4.
4. Ranking uses the canvas formula, not server ranking (D-3).

**This is not a backend diagnosis.** The production path is the agent `find_filters` prompt and `services/agent/src/agent/find_interpretation.py`, with seat handling in `services/listing/src/listing/find_criteria.py` / `find_registry.py`. This run did not exercise those files. The local web mock (`mock-api.mjs`) has **no seats concept** either, so E16 cannot be judged from web e2e. E16 must be verified on the production search contract per [Demo E](../specs/056/E-ai-reliability.md): both turns in the second request, exact seats min = max = 2, the Ministry's `MX 5` commercial name plus separate `S` trim, never a concatenated title. 061E U4.1 then styles the retained-results state.

## Acceptance

| ID | Result | Evidence |
|---|---|---|
| U0.1 | **Met for routes and their main states**, 186/186 captures at 1440, 1440 × 824, 390, he + en, mock only | `web/visual-output/061a-before/` + `.sha256` (local). Not captured: guest private questions, live banners, photo viewer, offline card (listed above) |
| U0.2 | **Met for screens; component sheets unverified** | Tables above; canvas `1797170213-00af`; D-1…D-10 |
| U0.3 | **Met** | Section above; hand-off to Demo E (E16) |

## Integrated refresh · 13 December

Use `f04391a`, tree `2670c5a74971f18fdad8114b2d6a6812905692df`, for the affected views before Photo Finish. This is `342337d` plus #298 at `3f367f4` and main at `6eb15dd`. Local archive `~/.t3/scratch/turbobid-061a-3f367f4/` contains the report, harness, PNGs, checks and manifest. All captures use controlled mock data.

Verified all 161 manifest entries, all 156 PNG widths and heights, and one matching check per state, language and size. The manifest SHA-256 is `0c6083a6dbdfb3f2cbc94fd0c613eb36f8fb3d13649c841110d3fbb7e91cf21f`. Hashing the concatenated lowercase hex PNG digests in filename order gives `19e2c0bdcd242a417eb55458348cd23d7894f576e3974e710ef01d5a44eebbbb`. The original 186 files still match their manifest and original hash, which used concatenated file bytes.

For comparison take 72 replacement views and 84 new ones from the refresh, then 114 unaffected views from the original. That gives 270 views across 45 states at the three sizes in both languages. Keep the 19 older states tagged with their source revision. This is a visual baseline, not evidence of the complete J2 service-answer journey. The seventh car's recorded test answer lacks evidence. On phones the conversation is visible and the background car pane is hidden. The Hebrew seller fixtures start with one English input. Component sheets, real devices, the second mileage-withholding reason, private guest answers, banners, viewer and offline view still need separate evidence.

| Finding | Decision and owner |
|---|---|
| Badge tip over vehicle details at 390 px | 061D positions the tip and 061H checks the result. `home-tip-seller-groups-he-390.png` shows the overlap. Keep the colour-only legacy state distinct from a numbered seller level. |
| Comparison panel under the fixed composer | 061F checks the panel, quick replies and focus at the laptop fold and on phone. See `sell-chat-plate-en-1440x824.png`. Keep G-1 and G-7 with 059I. |
| Comparison absent for missing data or personal imports | Preserve RI-5 in 061E/F. Omit the panel and keep the result neutral. |
| Guidance in buyer and owner views | All six locale/size combinations show the suggestion once on each owner surface and none on the recorded buyer and visitor surfaces. Keep the redaction tests for older responses. |

## Appendix · capture harness

`web/visual-output/061a-harness/capture-061a.spec.ts` (gitignored), with `playwright.config.ts` starting `node e2e/mock-api.mjs` on 4621 and `next start --port 3621`. States:

```text
home · home-signed-in · home-empty (noLive) · home-rank-failed (failRank) · home-seven-live (extraLive 6)
closed-auctions (?status=closed)
find-results "family car, automatic" · find-show-more "every match" (extraLive 6) · find-zero "nothing"
find-clarification "sports car 80?" · find-rate-limited "limit" · find-split (results, then "sports car")
listing-live · listing-live-signed-in (buyer) · listing-live-owner (seller) · listing-ask-pinned (home Ask) · listing-closed
sell-chat-signed-out "I want to sell my car" · sell-chat-plate (seller, then fixture plate)
sell-form-legacy /sell · seller-draft · seller-checking · seller-check-failed · seller-live (/sell/[id])
sign-in · sign-up · my-bids (buyer) · my-listings (seller) · notifications (buyer, stubbed 3 fixture items)
not-found · account-menu-open
```

Each test: `POST /__reset` with the state's setup, set viewport, sign in if needed (`e2e/helpers.signIn`), open `/<locale><path>`, wait for network idle, run the state's steps, zero `HH:MM:SS` clocks, screenshot with animations off.
