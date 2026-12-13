# Demo L · Control inventory (inventory phase only)

13 December 2026 · Usability reviewer · [Spec 056L](../specs/056/L-interface-audit.md) · [Requirements delta](../specs/056/requirements.md) · [ADR 015](../adr/015-demo-contracts.md) · [Queue](../next-steps.md)

This is the **inventory-only** pass of 056L that the queue assigns to the usability reviewer. It records what renders and what each control does, so the final L1–L4 pass has a fixed list to edit against. No copy, web, test or feature changes were made. 061A owns visual baseline screenshots and layout. This page covers behaviour and usability only.

## Baseline and method

| Item | Value |
|---|---|
| Product revision inspected | `a8b267d` (main after #296, 059C). `git diff a8b267d 2f0edda -- web` is empty, so the worktree at `2f0edda` serves exactly that web build |
| Build | `LISTING_API_URL=http://127.0.0.1:4622 npm run build` in `web/`, served with `next start --port 3622` |
| Backend | `web/e2e/mock-api.mjs` on port 4622, reset before every page load. No AWS, Bedrock, Postgres or provider call. No live site |
| Rendered inventory | [collect-controls.mjs](demo-l/collect-controls.mjs) records every interactive element that renders (`a[href]`, `button`, inputs, `select`, `textarea`, `summary`, ARIA widget roles, positive `tabindex`). It covers 17 routes, 3 roles (guest, buyer “Avi Buyer”, seller), HE and EN, and widths 320, 390, 768, 1280 and 1366. It also records 12 clicked states at 390 and 1366 and console errors, sideways overflow and target size per control. Raw output is archived locally as `rendered-controls.json` |
| Checklist comparison | [compare-controls.mjs](demo-l/compare-controls.mjs) maps each rendered control to a row ID below. It lists anything unclassified, and any row ID expected on a route that did not render. Results are in [Rendered versus checklist](#rendered-versus-checklist) |
| Existing coverage | 138 Playwright tests in `web/e2e/` and the Vitest suite were read and mapped to rows. Results of a local run against the same build are in [Existing test run](#existing-test-run) |

The collector's accessible names approximate the browser's own computation (`aria-labelledby`, `aria-label`, label, text, image alt, title). They suffice for classification. The final pass should still confirm names with a screen reader on real devices.

### Roles available in the mock

| Spec role | How exercised locally | Limit |
|---|---|---|
| Guest | No session | — |
| Signed buyer | `buyer@example.test` (account locale EN) | — |
| Seller | `seller@example.test` (account locale HE), owner of every fixture listing | — |
| Current leader | The buyer after placing the minimum bid on the live Mazda | No leader indicator renders (see F3) |
| Outbid | Not reachable in the mock without a second bidder session in parallel | No outbid state exists in the product (F3) |

## Classification key

- **Decision** is the reviewer's proposal for the final L pass: keep, combine, move, remove, fix. Copy and hierarchy changes belong to the L Builder after feature branches settle. Behaviour changes, API changes and removal of required functionality need Tomer or a feature owner, as noted.
- **Blocker** means a user cannot complete a required 056 journey or would be misled. **Copy** means stale, redundant or inconsistent text. **Polish** means hierarchy, size or comfort.
- **Owner** names the 056, 059, 061 or 062 package that already changes the control. L should not edit it before that package merges.
- **Evidence** cites the e2e spec that covers the row (`file › test`), or `rendered` (seen in the collector run), or `code` (read at `file:line`, not exercised).

## Summary

### Journey findings and scope decisions

The following observations describe the baseline. The disposition distinguishes planned work, verified faults and controls outside the current scope.

| # | Finding | Where | Owner |
|---|---|---|---|
| F1 | **A guest cannot get any answer about a car.** Typing a question as a guest shows only “Sign in to ask a question” and sends nothing. 056 requires a private guest preview-answer | `AskBar.tsx` `ask()`; `car-chat.spec › C4 guest` | Demo D |
| F2 | **Public submission and guest return are different flows.** The current signed-in Ask submits directly. The guest preview, return to an editable review and explicit Publish or Send are missing. Preserve the existing authenticated endpoint and label public intent. No automatic publication on sign-in | `AskBar.tsx`, [access matrix and ASK-2](../specs/056/requirements.md), [D2 and D5](../specs/056/D-guest-questions.md) | Demo D. 059D owns content and privacy |
| F3 | **Bidders get no leader or outbid state on the car page.** After a bid, “Your bid of ₪X is the highest” is a one-off status line. If someone outbids, the page polls the price silently. There is no outbid notice, no “you lead” mark, and no reconnect indicator when polling fails (errors are swallowed) | `BidForm.tsx`, `useLiveListing.ts` `refresh()` catch | Demo G, F |
| F4 | **Place bid stays enabled after the countdown reaches zero** (“closing”), until the server closes the auction. A confirm then yields a server refusal. The pending-close state is not explained | `PriceBar.tsx` `PlaceBid`, `TimeLeftText` | Demo G |
| F5 | **The public announcements area does not exist**: no banner, grouping, dismiss, recent list, preferences, mute or clear | — | Demo H, I |
| F6 | **Only email and password authentication exists.** No Google button and no single return mechanism. A failed return has no surface | `SignInForm.tsx` | Demo B |
| F7 | **Typed work is lost across sign-in.** The chat bar's draft text and the home search are not carried through `/sign-in?next=`. `next` keeps the path but drops the query, so a guest on `/?status=closed` returns to live auctions | `AccountMenu.tsx` (`next: pathname`), `HomeSearch` sign-in line (`next: "/"`) | Demo B |
| F8 | **Ordinary sign-in applies the account language.** Preserve that existing rule. AUTH-2 requires a protected return to restore the initiating language for that action, even if the account differs. Do not overwrite the saved preference | `useAuthSubmit.ts`, [I-2.a](../specs/010-web-ui.md), [B3](../specs/056/B-google.md) | Demo B |
| F9 | **Gallery tiles open an enlarged viewer.** No additional magnification or dedicated Share button was found. Check public URL sharing via the browser. The inventory alone does not require new controls | `Gallery.tsx`, `PhotoViewer.tsx`, [listing board](../specs/060-ui-photo-finish.md) | 061E and L |
| F10 | **The sell form and the nav “Sell a car” tab still exist** beside chat selling. ADR 013 and the queue record “chat-first, no Sell tab”. Removal waits for 059H/I cutover (ADR 015 keeps the owner route until then) | `MainNav.tsx` LINKS, `/sell` | 059H, 059I |
| F11 | **Six pixels of horizontal overflow at 320 px** in 32 signed-in Hebrew captures across 16 routes. The shared header is the first suspect. Verify the element responsible before changing widths | [Measured overflow](demo-l/comparison.md) | 061D owns header, 061H and L verify |
| F12 | **All 218 guest records include a 401.** The current guest session probe expects a 401. The collector records status text without the request URL. Trace the request before attribution, keep genuine failures visible and separate a missing session from a service fault | `SessionProvider.tsx`, `getMe` | Demo B and L |
| F13 | **The shared mock caused 20 signed-in notifications page exceptions.** The screen fell back to the framework’s English controls in both locales. The mock returned an incompatible profile shape. No evidence of the same API failure in production | [G-14](061a-baseline.md), ER1 | 061G repairs mock and localized recovery. L retests |
| F14 | **Non-owner seller routes have no heading or main recovery action.** In 40 buyer captures across four routes the console included 29 instances of 404 and one 500. Ten live-listing cases logged neither. Keep missing and foreign listings indistinguishable | `SellerListingView`, SR15 | 061F owns recovery. L retests |

### Accessibility and behaviour defects (L can fix in the web layer once owners settle)

| # | Finding | Where |
|---|---|---|
| A1 | The masthead carousel auto-advances every 5 s with no visible pause control. It holds only on hover or focus and stops under reduced motion (WCAG 2.2.2) | `useCarousel.ts`, `Masthead.tsx` |
| A2 | Chat-bar error notices **disappear after 5 s** (`useComposerNotice`). A slow reader or a screen reader user can lose the refusal, such as a rate limit, along with its minutes | `useComposerNotice.ts` |
| A3 | At 390 px the baseline has 22 rows with boxes under 40 CSS px and 12 at 40–43 px. The supplement adds CV15 at 113×21 (see [targets](#targets-below-44-px)). The worst: bid-count history button 14 px wide (AU1), close-notifications 18×18 (H11), filter-chip remove 28×28 (HM15), attach and camera 36×36 (CV4, CV5), Translate 41×25 (LS11), Clear 32×25 (HM10). Not triggered in the run but read from code: the chat-notice close (28 px) and the seller “Delete file” | `PriceBar.tsx`, `NotificationsPanel`, `FilterChips.tsx`, `ChatBar.tsx`, `TranslatableText.tsx`, `UploadRowFrame.tsx` |
| A4 | In Hebrew the bid panel shows **two buttons with the same name**, “הגשת הצעה”: the Place bid toggle and the form's submit. In English they are “Place bid” and “Bid” | `auction.place_bid`, `auction.submit` |
| A5 | “New conversation” clears the whole history at once, with no confirmation and no undo. The history is in memory only, so a reload also drops it silently | `Transcript.tsx`, `ConversationProvider.tsx` |
| A6 | The answer card shows two links to the same anchor: “more” and “See the answer's sources” | `AnswerCard.tsx` |
| A7 | Translate is offered only to signed-in users. A guest reading a question in the other language cannot translate it | `TranslatableText.tsx` (`user && …`) |
| A8 | Price-bar polling failures are silent (see F3), and so is the notification count failure: the bell shows 0 | `NotificationBell.tsx` `.then(…, () => 0)` |

### Stale, redundant or inconsistent copy (for the L copy pass)

| # | Text (EN / HE) | Issue | Proposal |
|---|---|---|---|
| C1 | Reserve field “Reserve price (NIS), optional” / **“מחיר מינימום”**. Bid hint “Minimum ₪X” / **“מינימום ₪X”**. Price bar “Reserve not met” / “לא הגיע למחיר המינימום” | In Hebrew, *reserve* and *minimum bid* use the same word. A buyer can read “מינימום ₪X” as the reserve | Distinct HE term for reserve (for example מחיר שמורה), confirmed by Tomer |
| C2 | Auth hint “We'll send a confirmation email from **AWS Notifications**…” | Backend service name in UI | “We'll email you a link to confirm.” Keep the one-click instruction |
| C3 | Seller consent “Files are read by an AI model (**Claude on AWS Bedrock**)…” | Service names. The disclosure is required, so this needs an owner decision on wording, not removal | Tomer: keep vendor naming or say “an AI model” |
| C4 | Odometer warning and mileage hint “…saves a **JPEG** without the capture date (**EXIF**)…” | Implementation detail, repeated in two places | One plain sentence: “For verification, attach the original photo file from your camera, not a browser capture.” |
| C5 | Sell chat `created`: “The draft is saved, and buyers cannot see it yet. Add its photos below, and documents with the paperclip, then send it for checks.” | The spec's example of repeated saved-draft instructions. It repeats `summary_intro` (“Buyers cannot see a draft”) and the draft strip (“hidden”) | “Draft saved” / “הטיוטה נשמרה”, with the next action as the dominant button |
| C6 | Sell chat `intro` (two sentences) under the heading “Sell your car” | Introductory paragraph the spec names | Placeholder or one line: “What's your plate number?” / “מה מספר הרכב?” |
| C7 | HE register mixes plural imperative (“שאלו את הסוכן”, “כתבו לי את המודעה”), infinitive (“להחליף את הטקסט שלי”) and noun forms (“הגשת הצעה”). The sell bar label says “התשובה שלך” but its placeholder says “התשובה שלכם” | Inconsistent voice and number | Pick one register for HE controls |
| C8 | Nav “מכירות” (Auctions) against “למכרזים הפעילים” (Browse live auctions) | Two Hebrew words for auction | One term |
| C9 | 404 “Back to all cars” against search “Back to all auctions” | Two names for the same destination | One label |
| C10 | “Ask the agent” | “Agent” is an internal concept to a first-time buyer | Tomer: “Ask about this car” style |
| C11 | Notifications empty state: “…Emails about your listings, bids and questions will also appear here.” | Promises a link between email and the list. Accurate only after 040. Verify | Keep if true, else trim |
| C12 | `chat.skip_to_bar` “Skip to the search bar” on home, while the same bar also sells and compares | Name narrower than function | “Skip to the chat bar” |
| C13 | Masthead “On sale” label, listing “Car file” label, rule dashes | Decorative labels, kept by 061 design. Visual, not behaviour | 061A decides |

Exact strings are in `web/messages/ui/{en,he}.json` (988 keys each, parity holds). A scan for Latin text inside Hebrew values found only product names (TurboBid, ABS), formats (PDF, JPG, PNG) and the items above.

## Inventory

Columns: **ID** · **Route / state** · **Roles** (G guest, B buyer, S seller, L leader) · **Name EN / HE** · **Purpose → result or endpoint** · **Pending / disabled / error** · **Actual (mock)** · **Decision** · **Evidence**.

Endpoints are web paths under `/api/listing/…`, rewritten to listing-service `/api/v1/…`.

### Entry and header (all routes)

| ID | Route / state | Roles | Name EN / HE | Purpose → result | Pending / disabled / error | Actual | Decision | Evidence |
|---|---|---|---|---|---|---|---|---|
| H1 | all | G B S | Skip to content / דילוג לתוכן | Jump to `#main` | — | Works, first tab stop | keep | rendered |
| H2 | home, live car | G B S | Skip to the search bar / דילוג לשורת החיפוש. On a car: Skip to the question bar / דילוג לשורת השאלות | Jump to `#chat-bar` | Absent on own or closed car | Works | keep, rename (C12) | rendered |
| H3 | all | G B S | TurboBid wordmark (link, `lang=en`) | `/` in the current locale. Also clears search, sell view and pending Ask, and collapses history (059A) | Modifier-click opens a new tab without reset | Works | keep | `home-reset.spec`, `car-chat.spec C1` |
| H4 | <700 px | G B S | Menu / תפריט (icon button, `aria-expanded`) | Toggle `#main-nav` panel. Escape and outside click close it and focus returns | — | Works. 40×40 px, under 44 | keep, fix size (A3) | `home.spec › 390px menu` |
| H5 | all | G B S | Auctions / מכירות | `/` | `aria-current=page` on home | Works | keep (C8) | `home.spec › 1,280px` |
| H6 | all | G B S | Sell a car / מכירת רכב | `/sell` (form) | — | Works. Guest is redirected to sign-in | remove after 059H/I (F10) | rendered |
| H7 | all | G B S | Closed auctions / מכירות שהסתיימו | `/?status=closed` | — | Works | keep | `home.spec › AC-13` |
| H8 | all | G B S | English / עברית (link, `hreflang`) | Same path and query in the other locale. Signed in: `PATCH /users/me {locale}` (keepalive, failure ignored) | — | Works. Chat draft, open panels and conversation history do not survive (full navigation) | keep, protect typed work (L) | `locales.spec`, `selling.spec › AC-26` (sell form survives) |
| H9 | all, signed out | G | Sign in / כניסה | `/sign-in?next=<path>`. Query dropped (F7) | Hidden while session unknown | Works | keep, carry query (Demo B) | `selling.spec › AC-26` |
| H10 | all, signed in | B S | Bell, “Notifications” or “N unread notifications” / התראות | Popover with the 5 latest: `GET /users/me/notifications?page=1&page_size=5` | Count failure shows 0 silently (A8) | Opens. The mock has no notifications route, so the list errors with Retry | keep | `notifications.spec` (routes stubbed) |
| H11 | bell open | B S | Close notifications / סגירת ההתראות | Close popover | — | Works | keep | rendered |
| H12 | bell open | B S | Mark all as read / סימון הכול כנקרא | `POST /users/me/notifications/read` | Disabled while marking | Not reachable in mock (no data) | keep | `notifications.spec` |
| H13 | bell open | B S | Notification row (link) | `/me/notifications?open=<id>`, expands and marks that row read | — | Not reachable in mock | keep | `notifications.spec` |
| H14 | bell open | B S | View all notifications / לכל ההתראות | `/me/notifications` | — | Link present. Shared mock destination fails under F13 | keep and retest with 061G | rendered |
| H15 | bell open, recent list request fails | B S | Retry / ניסיון חוזר | Retry the recent list once | Show a problem and Retry on 503 | On the stubbed 200 response, Retry disappeared and the empty state appeared. Populated recovery still open | keep and retest with 061G | `bell-failed` and `bell-retried` |
| H16 | all, signed in | B S | Account button, display name (icon only under 375 px, name stays accessible) | Radix menu | — | Works | keep | `pages.spec › sign up` |
| H17 | account menu | B S | My listings / המודעות שלי · My bids / ההצעות שלי · Notifications / התראות | `/me/listings`, `/me/bids`, `/me/notifications` | — | Works | keep | rendered |
| H18 | account menu | B S | Sign out / יציאה | `DELETE /sessions/current`. Forgets the saved sell form, clears the user, refreshes. The history provider remounts | Any failure other than “already signed out” keeps the session **with no message** | Works | keep, show failure (polish) | `pages.spec`, `conversation.spec › signing out clears the history` |
| H19 | entry by QR or direct link | G | — | A QR resolves to a normal URL. No QR-specific UI exists | — | Direct `/he`, `/en`, `/listings/{id}` work. Locale negotiation per `locales.spec` | keep. The QR slide belongs to 062C | `locales.spec` |
| H20 | browser Back and Forward | G B S | — | Back restores home scroll and search (059A HR-2). Forward returns to the car | — | Works for search and home. Filter panel state is URL-backed | keep | `conversation.spec`, `car-chat.spec C1` |
| H21 | unknown page | G B S | Back to all cars / חזרה לכל הרכבים | `/` | — | Localized 404, HTTP 404 | keep, rename (C9) | rendered `unknown`, `listing-unknown` |

### Home

| ID | Route / state | Roles | Name EN / HE | Purpose → result | Pending / disabled / error | Actual | Decision | Evidence |
|---|---|---|---|---|---|---|---|---|
| HM1 | masthead | G B S | Ask the agent / שאלו את הסוכן | Opens the shown car's page with its conversation open (059C). With no car on sale, goes to `#chat-bar-input` | Stops the rotation | Works | keep, rename (C10) | `car-chat.spec C1` |
| HM2 | masthead | G B S | Browse auctions / לכל המכירות | Anchor `#all-auctions` | — | Works | keep | rendered |
| HM3 | masthead | G B S | Cover photo (link, name = car title) | `/listings/{id}` | — | Works | keep | rendered |
| HM4 | masthead, more than one car | G B S | Show {car} / הצגת {car} (one per car, `aria-current`) | Show that car | — | Works, 44×44 | keep | `home.spec › RV-4` |
| HM5 | masthead | G B S | Previous car / Next car (mirrored in HE) | Cycle | — | Works | keep, add pause (A1) | `home.spec › RV-4` |
| HM6 | masthead badges | G B S | Seller / Car marks (`role=img`) | Information only. **Not** a control | — | Not focusable | keep. Badge detail lives on the car page | rendered |
| HM7 | rows | G B S | See all: Ending soon / Best documented / לכל הרשימה | Sets `sort`, scrolls and focuses the list | — | Works | keep | `home.spec › AC-10` |
| HM8 | rows, list, search | G B S | Card (whole card is one link, name = car title) | `/listings/{id}` | — | Works. Badges are not separate controls | keep | `home.spec`, `two-badges.spec` |
| HM9 | list | G B S | Filter / סינון (with count) | Toggles a GET form, so filters live in the URL | Escape and outside click close it | Works | keep | `home.spec › AC-12` |
| HM10 | filter open | G B S | Make, Model, From year, To year, Max price fields · Apply / החלה · Clear / ניקוי | `/?…#all-auctions`. Clear keeps status, sort and badge params | Native number limits only. Out-of-range values show the browser's own bubble | Works | keep | `home.spec › AC-12` |
| HM11 | list, live | G B S | Sort / מיון → Best documented / Ending soonest | URL `sort=` | — | Works | keep | `home.spec › AC-12` |
| HM12 | list scroll | G B S | — (infinite list, 12 per page) | `GET /listings?page=n` near the end. “Loading more” then the end line | Failure shows ProblemMessage and stops paging. **No retry control** | Works | fix: add Retry (polish) | `home.spec › AC-11` |
| HM13 | no live cars | G B S | Sell a car / למכירת רכב (in the empty notice) | `/sell` | — | Code path. Fixture has cars | keep until F10, then point at the chat | code `page.tsx` |
| HM14 | filtered empty, closed empty | G B S | — | Text only | — | — | keep | code |
| HM15 | find results | G B S | Remove filter {chip} / הסרת הסינון (× per chip) | Re-runs find with the remaining criteria, or narrows locally | Ignored while finding | Works. 28 px target (A3) | keep, fix size | `find.spec › AC-15` |
| HM16 | find results | G B S | Back to all auctions / חזרה לכל המכירות | Clears search and sell view, focuses the bar | — | Works | keep | `find.spec › AC-14` |
| HM17 | find results | G B S | Clarification and alternative choices (one button per choice) | Re-runs find with that choice (only an explicit choice broadens) | — | Works with mock clarifications | keep | `find.spec`, `conversation.spec` |
| HM18 | find results | G B S | Show N more matches / הצגת N רכבים מתאימים נוספים | Reveals the rest without a request, focuses the first added card | — | Works | keep | `find.spec › AC-4–6` |
| HM19 | home | G B S | Plate lookup | Not on home. Lookup exists only on `/sell` (form) and in the sell chat. 056 C requires a public lookup for guests | Guest is sent to sign-in | — | gap, owner Demo C, 059H | code `CreateListing.tsx` |

### Chat bar and conversation (home and car page)

| ID | Route / state | Roles | Name EN / HE | Purpose → result | Pending / disabled / error | Actual | Decision | Evidence |
|---|---|---|---|---|---|---|---|---|
| CV1 | home | G B S | Input “Your answer…” or find placeholder, label per bar | Text up to the find limit. Enter submits | Disabled until the session is known (SC-6) | Works | keep | `ask-enter.spec`, `sell-chat.spec › SC-6` |
| CV2 | home | G B S | Find / חיפוש (submit) | `POST /listings/find`. Results replace the browse view. Selling words switch to the sell view | Disabled while pending and before hydration. Status “Finding…”. Failure keeps the text and shows the refusal for 5 s (A2) | Works | keep | `find.spec`, `sell-chat.spec › 429 and 503` |
| CV3 | car page, live, not own | G B S | Ask / שליחה (submit) | `POST /listings/{id}/questions` (signed in). Guest gets the sign-in line (F1) | Disabled while asking. Status “Asking…” | Works for buyer. Guest is blocked | fix via Demo D | `questions.spec`, `car-chat.spec` |
| CV4 | home | G B S | Attach a photo of the plate or the vehicle licence / צירוף תמונה… (with own draft: Attach a document / צירוף מסמך) | Hidden file input. Plate photo → `POST /sell/plate-photos` then a turn. Document → draft's documents | Disabled while pending. Guest gets the sign-in line. A wrong type or size is refused locally with a sentence | Works | keep | `sell-chat.spec › 12 MB or GIF`, `AC-26` |
| CV5 | home | G B S | Take a photo / צילום תמונה | Camera dialog (`getUserMedia`, environment camera) | Denied or unavailable states offer the native camera or attach. Cancel closes it | Opens. No camera in headless run, so the dialog shows “unavailable” with fallbacks | keep, test on devices | `sell-chat.spec › AC-18`, rendered `camera-open` |
| CV6 | camera dialog | G B S | Take photo / צילום · Use photo / שימוש בתמונה · Retake / צילום מחדש · Open device camera / פתיחת מצלמת המכשיר · Attach a file / צירוף קובץ · Cancel / ביטול | Capture, review, then use (same path as CV4) | Take photo disabled until the video plays. Use photo disabled while pending | Only the fallback branch is reachable headless | keep, device check | `sell-chat.spec › AC-18` |
| CV7 | notice card | G B S | Close / סגירה (×) | Dismiss the thin card | Errors also auto-dismiss after 5 s (A2) | Works. 28 px (A3) | keep, fix size and timing | rendered |
| CV8 | subject present | G B S | Agent mark: Open conversation / Close conversation / Show chat / Show conversation (N messages) | Toggles the history column (≥1200 px) or the chat pane (<1200 px). Never submits. Draft kept | — | Works | keep | `car-chat.spec C2`, `conversation.spec` |
| CV9 | context line | G B S | Compare last two cars privately / השוואה פרטית של שני הרכבים האחרונים | Local comparison from the last two cars opened. No request | Hidden while pending | Works | keep | `private-comparison.spec`, `conversation.spec › §7` |
| CV10 | conversation open | G B S | Hide conversation / הסתרת השיחה | Collapse | — | Works | combine with CV8? Two controls do the same | `conversation.spec` |
| CV11 | conversation open | G B S | New conversation / שיחה חדשה | Remounts the provider. All turns are lost | No confirmation (A5) | Works | fix: confirm or undo | code `Transcript.tsx` |
| CV12 | search turn | G B S | Show these results / הצגת התוצאות האלה | Re-runs that search against today's cars, from any page (goes home first) | — | Works | keep | `conversation.spec › §1` |
| CV13 | question turn | B | See the answer's sources / למקורות של התשובה (link) | `/listings/{id}#question-{qid}` | — | Works | keep | `car-chat.spec` |
| CV14 | <1200 px, open | G B S | Chat / Car or Results pane switch (`aria-pressed`) | One pane at a time, each keeps its scroll | — | Works | keep | `conversation.spec › §3` |
| CV15 | open conversation on own or closed car | G B S | Manage your listing / ניהול המודעה שלך · Browse live auctions / למכרזים הפעילים | Owner goes to `/sell/{id}`. Non-owner on a closed car goes to `/` | No question box | Absent on direct entry with chat closed. The owner’s live car and closed car for guest and buyer passed in HE/EN at 390 and 1366 px. Closed owner untested | keep (C8), review hit area (A3) | `owner-ask-open`, `closed-car-open-chat`, `car-chat.spec.ts:351–377` |
| CV16 | failed question | B | — | The turn shows the refusal. Retry means typing again (text kept) | — | Works | keep | `car-chat.spec › offline question` |
| CV17 | change car | G B S | — | Opening another car changes the subject and divider. Pending answers stay with their car | — | Works | keep | `car-chat.spec C3`, `conversation.spec › §5` |

### Listing (car page)

| ID | Route / state | Roles | Name EN / HE | Purpose → result | Pending / disabled / error | Actual | Decision | Evidence |
|---|---|---|---|---|---|---|---|---|
| LS1 | gallery | G B S | Photo N of M (button per visible photo, up to 5) | Opens the viewer at that photo | — | Works. Focus ring two-tone | keep | `car-page.spec › AC-19`, `spec 025` |
| LS2 | gallery, more than one photo | G B S | All photos (N) / כל התמונות (N) | Viewer at photo 1 | — | Works | keep | `car-page.spec › AC-19` |
| LS3 | viewer | G B S | Previous photo / Next photo (arrows mirrored in HE), counter `aria-live` | Cycle | — | Works | keep | `car-page.spec › AC-19` |
| LS4 | viewer | G B S | Close the photos / סגירת התמונות. Escape | Close, focus to opener | — | Works | keep | `car-page.spec › AC-19` |
| LS5 | viewer | G B S | Zoom | Not present (F9) | — | — | none needed (“where present”) | code |
| LS6 | listing badges and seller detail badges | G B S | Seller shield, Car finding (buttons, `aria-expanded`) | Expand the reasons panel below. Both can be open | Pending badge renders as text, not a button | Works | keep | `two-badges.spec`, `disclosure.spec` |
| LS7 | badge panel | G B S | Reason source lines, document page, evidence | Information. Any links inside are document references, not navigation | — | Works | keep | `two-badges.spec`, `disclosure.spec` |
| LS8 | documents | G B S | Documents bar (one button for the whole list), then one button per document row (accordion, one open at a time) | Show the list, then that document's verified facts | — | Works | keep | `car-page.spec › AC-7` |
| LS9 | Q&A | G B S | Show N more questions / עוד N שאלות | 3 → 6 → 11 → all | — | Works | keep | `questions.spec` |
| LS10 | Q&A answer | G B S | N more sources / Fewer sources | Show all citations | — | Works | keep | `questions.spec` |
| LS11 | Q&A and awaiting replies on My listings | B S | Translate / תרגום · Show original / הצגת המקור | `POST /questions/{id}/translation` | “Translating…” while pending. Failure shows an alert | Works. **Signed-in only** (A7). Inline target (A3) | 057 ST-9 and ST-AC-6–8 for public questions and replies | `questions.spec` |
| LS12 | Q&A | — | Seller statement label | Text | — | — | keep | — |
| LS13 | ending soon sidebar | G B S | Card links to other live cars | `/listings/{id}` | Failure shows ProblemMessage | Works | keep | `car-page.spec › AC-25` |
| LS14 | live car | G B S | Share | Browser’s normal public URL | No dedicated control | No app Share button (F9) | Verify a clean public URL in a new guest session | L1 |
| LS15 | description | G B S | Seller description | Locale-specific listing copy | No Translate control | 057 covers questions and replies only | Retain listing language fallback | code |
| LS16 | listing, registry block | G B S | Registry details for verification / פרטי רישום לאימות (disclosure summary) | Opens the plate and registry fields for checking | — | Works; summary box 41 px high | keep, raise to 44 | collector |

### Auction (price bar and bid)

| ID | Route / state | Roles | Name EN / HE | Purpose → result | Pending / disabled / error | Actual | Decision | Evidence |
|---|---|---|---|---|---|---|---|---|
| AU1 | price bar | G B S | Bid count button (“N bids” + hidden “Bid history”) | Toggle the history panel. Works after close too | — | Works | keep | `pages.spec › U-1.a` |
| AU2 | live, guest | G | Sign in to bid / כניסה כדי להציע | `/sign-in?next=/listings/{id}` | Hidden while session unknown | Works | keep; Demo B adds the return | rendered |
| AU3 | live, signed, not own | B | Place bid / הגשת הצעה (`aria-expanded`) | Toggle the bid panel | **Enabled after time-left reaches “closing”** (F4) | Works | fix via Demo G | `bid-confirm.spec` |
| AU4 | own live car | S | “This is your listing.” | Text, no control | — | Works | keep | rendered |
| AU5 | bid panel | B | Amount input (prefilled with minimum, selects on focus) · Bid / הגשת הצעה | Client checks minimum and cap, then confirm dialog | Below minimum or above ₪5,000,000 shows an inline alert | Works | keep, rename HE submit (A4) | `bid-confirm.spec`, `pages.spec › keyboard` |
| AU6 | confirm dialog | B | Edit / עריכה (initial focus) · Confirm / אישור | `POST /listings/{id}/bids`. Escape, overlay or Edit sends nothing and returns focus to the amount | Both disabled while pending. “Submitting…” | Works | keep | `bid-confirm.spec` |
| AU7 | after bid | B L | “Your bid of ₪X is the highest.” | Status line | A refusal with a new minimum prefills it and shows the problem | Works. **Goes stale when outbid** (F3) | fix via Demo G | `bid-confirm.spec` |
| AU8 | reserve | G B S | Reserve met / Reserve not met badge | Text | — | Works (C1) | keep, fix HE term | rendered |
| AU9 | closed | G B S | Outcome line: sold to {name} for ₪X / not sold / no bids | Text | — | Works for the sold fixture | keep | `pages.spec` |
| AU10 | live | G B S | Countdown | Server-clock based, 1 s tick, poll every 5 s while visible | Poll failures are swallowed (F3) | Works | keep, add reconnect state (G) | `pages.spec`, unit tests |
| AU11 | outbid, reconnect, pending close | B L | — | No UI exists | — | — | gap (Demo G, F) | — |

### Sell (chat and form)

| ID | Route / state | Roles | Name EN / HE | Purpose → result | Pending / disabled / error | Actual | Decision | Evidence |
|---|---|---|---|---|---|---|---|---|
| SL1 | home sell view | B S | Back to all auctions / חזרה לכל המכירות | Leave the sell view. The chat log is lost, the draft (if created) kept | — | Works | keep | `sell-chat.spec` |
| SL2 | sell view | B S | Duration buttons (five fixed lengths, group label) | A turn with that duration | Disabled while pending | Works | keep | `sell-chat.spec › AC-20` |
| SL3 | sell summary | B S | Create draft / יצירת טיוטה | `POST /listings` with chat values and written text | “Creating…”. Problem shown in card | Works | keep | `sell-chat.spec › AC-21` |
| SL4 | sell summary | B S | Continue in the form / המשך בטופס | Saves chat values to session storage, goes to `/sell` | — | Works | remove after cutover (F10). Redundant path | `sell-chat.spec › AC-21 (SW-9)` |
| SL5 | after create | B S | Open draft / פתיחת הטיוטה | `/sell/{id}` | — | Works | keep | `sell-chat.spec` |
| SL6 | own draft in chat | S | Save changes / שמירת השינויים | `PATCH /listings/{id}` with changed values only | “Saving…” | Works | keep | `sell-chat.spec › own draft` |
| SL7 | own listing in chat | S | Car page / דף הרכב · Your listing's page / דף המודעה שלך | Links | — | Works | keep | `sell-chat.spec › own live listing` |
| SL8 | chat files | S | See the listing's badges and reasons (link) plus the seller file controls (SR rows) | Same as seller page | — | Works | keep | `sell-chat.spec › AC-27` |
| SL9 | `/sell` form | B S | Plate field · Look up / חיפוש | `GET /registry/plates/{plate}`, also 600 ms after typing | “Looking up…”. Invalid plate or registry outcome shown | Works | keep until cutover | `selling.spec › AC-22` |
| SL10 | `/sell` form | B S | Mileage, Starting price, Reserve price (optional), Duration select, custom end (datetime-local) | Local validation, then `POST /listings` | Field-level errors. Registry-mileage floor | Works | keep until cutover (C1) | `selling.spec` |
| SL11 | `/sell` form | B S | Write my listing / כתבו לי את המודעה · Write again · Replace my text / Keep my text | `POST /listings/text`. Confirm before overwriting own edits | Disabled until mileage is valid. Failure invites typing | Works | keep | `selling.spec` |
| SL12 | `/sell` form | B S | Language tabs Hebrew / English with title and description per language | Edit both languages | Errors switch to the tab with the problem | Works | keep | `selling.spec › AC-26` |
| SL13 | `/sell` form | B S | Create draft / יצירת טיוטה | `POST /listings`, then `/sell/{id}` | “Creating…” | Works | keep until cutover | `selling.spec` |
| SL14 | resume | B S | — | Form values persist in session storage across locale switch and reload. Sign-out forgets them | — | Works | keep | `selling.spec › AC-26` |
| SL15 | sell, guest | G | Selling words or a photo → “Sign in to sell your car here.” | Nothing sent | — | Works | Demo B/C/059H change this to lookup-first | `sell-chat.spec › signed out` |

### Seller page `/sell/{id}` and corrections

| ID | Route / state | Roles | Name EN / HE | Purpose → result | Pending / disabled / error | Actual | Decision | Evidence |
|---|---|---|---|---|---|---|---|---|
| SR1 | draft, check failed | S | Add photos / הוספת תמונות (file picker, up to 8) | `POST …/photos` with progress | Disabled at 8. Per-row error | Works | keep | `selling.spec › AC-22` |
| SR2 | file rows | S | Delete / מחיקה (named “Delete {file}”) | `DELETE …/photos/{id}` or `…/documents/{id}` | Disabled while uploading. **No confirm, no undo** | Works | keep, size (A3) | `selling.spec` |
| SR3 | file rows, failed | S | — | An upload error shows on the row. **No retry button**: delete and re-add | — | Works | fix: add Retry (polish, 059G owns uploads) | code `UploadRowFrame.tsx` |
| SR4 | photos | S | Cover | First photo is the cover by order. **No “make cover” control** | — | — | gap (J2, 059G) | code `PhotoUploads.tsx` |
| SR5 | documents | S | Add documents / הוספת מסמכים | `POST …/documents` | Per-row error | Works | keep | `selling.spec › AC-24` |
| SR6 | document row | S | Check again / בדיקה חוזרת | `POST …/documents/{id}/recheck` | Disabled while pending | Works | keep | `document-checks.spec` |
| SR7 | slow or failed refresh | S | Refresh checks / רענון הבדיקות | Reload the listing | — | Works | keep | `document-checks.spec` |
| SR8 | draft | S | Send for checks / שליחה לבדיקה · Submit again / שליחה מחדש | `POST …/submit` | Disabled without a photo or while uploading. “A photo is needed” | Works | keep | `selling.spec › AC-22, AC-25` |
| SR9 | badge actions | S | Upload a document · I don't have it · Reopen · Confirm (service gap radio) · Proceed with this conflict (with checkbox) | `PUT …/badge-actions/{id}` | Disabled while busy. A stale revision says so and refreshes | Works | keep | `disclosure.spec` |
| SR10 | mileage review | S | Check original photo date · Use {km} · Save mileage (input) · Upload another photo | `PUT …/mileage` | Saving status, alert on error | Works | keep (C4) | `disclosure.spec`, unit tests |
| SR11 | nudges (live) | S | Upload {document type} (file picker) | Adds a document | — | Works | keep | `selling.spec › AC-24, 037c` |
| SR12 | evaluated | S | See the public page / לדף המודעה כפי שהקונים רואים אותו | `/listings/{id}` | — | Works | keep | rendered |
| SR13 | edit language | S | — | Seller page has no title or description editing after creation. The chat Save changes covers numeric values only | — | — | gap if 059I requires it | code |
| SR14 | Q&A reply and removal | B S | Reply field · Publish reply / פרסום התשובה · Publish as is / פרסום כפי שהיא · Edit reply / Save reply / Cancel · Remove / Remove question / Cancel | `POST/PATCH /questions/{id}/reply`, `POST …/accept`, `DELETE /questions/{id}` | Seller replies only. Asker may remove their own question. Confirm removal in a dialog | Disabled while pending. Field errors | keep | `questions.spec › AC-36` |
| SR15 | `/sell/{id}` as a signed-in non-owner | B | Problem text only | Generic localized unavailable heading and a safe return link | Distinguish retryable service failure without revealing ownership | No main recovery action (F14) | fix in 061F | collector, buyer on seller-* routes |
| ER1 | any route after a client exception | G B S | Reload · Back (Next default, English only) | Recovery from a crash | — | Unlocalized default page (F13) | replace with a localized `error.tsx` | collector, `/me/notifications` on the mock |

### Account

| ID | Route / state | Roles | Name EN / HE | Purpose → result | Pending / disabled / error | Actual | Decision | Evidence |
|---|---|---|---|---|---|---|---|---|
| AC1 | `/sign-in` | G B S | Email, Password, Sign in / כניסה | `POST /sessions`, then `next` in the account locale (F8) | “Signing in…”. Field and form errors | Works | keep; Demo B adds Google | `pages.spec` |
| AC2 | `/sign-in` and `/sign-up` | G B S | Create an account / יצירת חשבון or Sign in / כניסה | Links to the other auth form, keeping the return target | — | Both links rendered | keep | rendered |
| AC3 | `/sign-up` | G B S | Email, Display name, Password, Create account | `POST /users` | 422 per field | Works (C2) | keep | `pages.spec › 422` |
| AC4 | `/me/*` signed out | G | — | Redirect to `/sign-in?next=` | — | Works | keep | `selling.spec › AC-26` |
| AC5 | `/me/listings` | S | Listing title link · Delete / מחיקה → dialog Delete listing / Cancel | `/sell/{id}`. `DELETE /listings/{id}` | Dialog disables while pending | Works | keep | `MyPages.test`, #287 tests |
| AC6 | `/me/listings` | S | Awaiting replies with Translate (LS11), reply and remove controls (SR14) and the listing link | Reply from the account | — | Works | keep | `questions.spec › AC-36` |
| AC7 | `/me/listings` empty | B | Sell a car / מכירת רכב | `/sell` | — | Works | point at chat after F10 | rendered |
| AC8 | `/me/bids` | B | Listing link, standing pill (winning, outbid, won, lost) | `/listings/{id}` | — | Works. The only place a bidder sees “outbid” | keep | `selling.spec › AC-27` |
| AC9 | `/me/notifications` | B S | Row toggle, action link, Load more, Retry | `POST …/notifications/{id}/read` | A failed read must leave it unread | Shared mock crashed (F13). Dedicated tests intercept the response | fix and verify in 061G | `notifications.spec`, `MyNotifications.test` |
| AC10 | auth failed return | G | — | Not applicable until Demo B | — | — | gap (B) | — |

### Public announcements

| ID | Exercise | Actual | Owner |
|---|---|---|---|
| AN1 | Banner, grouping, dismiss | Absent | Demo H |
| AN2 | Recent list | Absent | Demo H |
| AN3 | Preferences (All, Matches only, Mute), clear | Absent | Demo I |
| AN4 | Alert click with an unsaved draft | Absent. The draft protection pattern exists only for the sell form's session storage | Demo H, 059I |

## Rendered versus checklist

The collector ([collect-controls.mjs](demo-l/collect-controls.mjs)) loaded 17 routes × 3 roles × 2 locales × 5 widths (320, 390, 768, 1280, 1366) on the local build, plus 12 clicked states (menu, filter, sort, account, bell, find results, camera, bid panel, bid confirm, badges, photos, car chat) at 390 and 1366. The mock was reset before every page. [compare-controls.mjs](demo-l/compare-controls.mjs) maps every rendered control to a row above; the result is [comparison.md](demo-l/comparison.md).

- **Baseline** recorded 654 states and 10,478 visible control occurrences. Excluding 716 repeated observations after 26 unavailable actions leaves 9,762 occurrences across 628 records. This covers 70 of 129 checklist rows. In the original records HM3 still relies on DOM order because the collector did not record attribute names.
- Initial records contained 2–31 visible controls. Including interaction attempts the range was 2–38. There were 510 initial loads and 144 action attempts. Of the attempts, 118 completed without a recorded action error and 26 did not reach the requested state.
- **Baseline checks** passed 119/124. Direct loads with chat closed correctly omit CV15. All five failures come from the same shared mock crash on the signed-in notifications page (F13). Keep these open until 061G verifies the page.
- **Supplementary checks** passed 4/4 on 28 records with 723 visible control occurrences. Both languages ran at 390 and 1366 px. Four owner and eight closed-car records verified the destination in an open transcript without a question box. Eight failed-bell and eight retry records verified a stubbed 503, then a 200 empty page on retry. Only the recent list with `page_size=5` was intercepted. Neither the unread count nor the full notifications page was stubbed.
- **Combined coverage** is 72 of 129 rows, including CV15 and H15. All 10,485 visible occurrences in the retained records matched one row each. Matching alone does not verify the action. The [comparison](demo-l/comparison.md#row-coverage) gives reasons for the 57 unobserved rows.
- The 26 unavailable attempts covered guest account and bell actions, bid confirmation by a guest or owner, the desktop mobile menu and owner chat through the absent Ask bar. Eight other attempts opened history instead of a bid form. Do not credit those as bid-form checks.
- The only measured horizontal overflow was 6 px in 32 signed-in Hebrew records at 320 px, across 16 routes. The notifications crash prevented checking the real page there.
- See F12–F14 for console and exception counts. Reproduce the isolated 500 on the buyer’s Hebrew draft route at 768 px and capture the actual failing request before attributing its cause.
- The two local JSON files stay outside Git. The [report](demo-l/comparison.md#scope) records their SHA-256 hashes. Run the collector against the same local mock build twice, once with no flag and once with `--supplement`. Run `node docs/audit/demo-l/compare-controls.mjs <baseline-file> <supplement-file>` to regenerate the report. Without the supplement the four extra checks remain unobserved.
- 059B, 059D, 060 and 061 add or remove controls. Rerun both scripts on the integrated build and add the new rows before L closes.

## Existing test run

Run on the local build against the mock API, ports 3622/4622, 13 December 2026:

- Vitest (`npx vitest run` in `web`): 48 files, **662 passed**.
- Playwright (`APP_PORT=3622 MOCK_API_PORT=4622 npx playwright test`): **411 passed** in 13.4 min, no failures, no retries.

The passing suite checks baseline behavior. Update the guest prompt tests under Demo D. Preserve the ordinary account-locale test and add separate protected-return cases under Demo B.

## Targets below 44 px

Measured at 390 px in both locales. The [generated comparison](demo-l/comparison.md) lists the smallest box for each row. A title link may stretch over its card, so verify actual hit areas before treating a short text box as a defect.

| Size band | Rows (smallest box) |
|---|---|
| Under 40 px | CV15 owner link 113×21 (supplement) · AC5, AC6, AC8, HM8 and LS13 link boxes 25–29 high · AU1 bid-count history 14×44 · H11 close notifications 18×18 · AC2, AC7, SR12 inline links about 20 high · H14 View all 87×21 · HM7 See all 89×25 · HM10 Clear 32×25 · LS11 Translate 41×25 · H17, H18 account-menu items 166×25 · HM15 chip remove 28×28 · H3 logo 136×29 · ER1 Reload 67×32 · CV4 attach, CV5 camera 36×36 · LS2 All photos 128×36 |
| 40–43 px | H4 Menu 40×40 · HM9 Filter 84×40 · HM11 Sort 79×40 · H1, H2 skip links 41 high · LS16 registry summary 41 high · H9 Sign in 75×42 · H10 bell, H16 account 42×42 · H5–H7 menu links 43 high |

Use 44×44 CSS px as the project target. Verify the effective hit area, adjacent spacing and inline context before classifying a small bounding box. The measurements alone cannot determine accessibility conformance.

## Checks that need the integrated build or real devices

Local mocks cannot settle these. They belong to the final L pass after 061H and to M.

| Check | Why it cannot be settled now | Needs |
|---|---|---|
| Every F row's replacement (guest answer, review before publish, leader and outbid, pending close, announcements, Google, lookup-first selling) | The owners' branches are not merged | Integrated build after 062A and Demo B–I, 059H–J |
| Re-inventory of every new or changed control | This list is the baseline. 059B, 059D, 060 and the 061 screens add or move controls | Run the collector in both standard and `--supplement` modes and compare both files on one integrated candidate. Extend routes and states for new surfaces |
| Camera capture, native capture, file picker sources, EXIF retention | Headless Chromium has no camera. Native pickers differ by OS | iOS Safari and Android Chrome |
| Software keyboard over the chat bar and bid dialog, safe areas, `100dvh` columns | Emulation does not raise a real keyboard | iOS Safari, Android Chrome |
| VoiceOver and TalkBack names, live regions (pending status, counter, bid status), RTL reading order | The collector approximates names. No AT runs headless | Real devices plus NVDA on laptop Chrome |
| 200% zoom and projected laptop at 1366×768 and 1280×720 with sharing | Layout is 061H's. Legibility while sharing needs the real projector | Laptop Chrome on the demo machine |
| Interaction feedback ≤200 ms, zero unexpected console errors on required paths | The collector records page elapsed time, not action-to-feedback latency | Measure on the integrated build, then M |
| Three first-time testers (L3) | Human sessions | After the final build |
