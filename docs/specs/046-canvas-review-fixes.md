# Spec 046: page fixes from Tomer's canvas review

Tomer reviewed screenshots of the live Hebrew site on a design canvas (10 Dec 2026, https://claude.ai/artifact/2sQciT4x4VGMGme5sRR1sM) and asked for the changes below. The canvas boards are mockups painted over screenshots. **Build the changes into the existing components.** Do not copy the mockup markup, and keep every live feature the screenshots did not show: the notification bell and account menu for a signed-in user, the ask bar, seller replies, removing a question, translation, bidding, and the English locale.

Amends spec 020 (HM-1 to HM-5), spec 025 (the Featured part) and TB-6. Implements `docs/spec.md` home, car page and sign-in. One PR, web only. No API, contract or data model change.

## 1. Changes

```mermaid
flowchart LR
    H[Home] --> H1[Masthead: carousel of real live cars<br/>replaces the concept artwork]
    L[Car page] --> L1[Colour check box removed]
    L --> L2[Bid box spread across its width]
    L --> L3[Document facts: one collapsed section]
    L --> L4[Q&A: 3 newest, see more 3, 5, rest]
    A[Sign in / sign up] --> A1[Big TurboBid logo<br/>replaces the concept artwork]
```

### Home (`Masthead`, `Featured`)

- **RV-1** The masthead becomes a carousel of real live listings. The concept artwork (`model-study-q3.webp`, the "סקיצת דגם / אאודי Q3" label and the "איור להמחשה" tag) no longer appears on the home page.
- **RV-2** The carousel shows the first 5 listings of the rank list (`status=live`, `sort=rank`), whatever their badge colours. This replaces TB-6's "both badges green" rule for the home page. With no live listing, the masthead shows no car and keeps its headline and two actions.
- **RV-3** The photo side shows the current car's cover photo, cropped with `object-fit: cover`, and links to its car page. The text side shows, in order: the overline with the orange dash and the text "במכירה עכשיו" / "On sale now" (replaces "הדגם הנבחר"); the buyer-facing name (spec 026) and the year on a second line in the display type; the facts line (mileage · gearbox); the highest bid (or the starting price when there is no bid, as the price pill already decides) and the time left, each under a small label. The Seller shield and Car icon form a separate pair at the far end of the price and time row, on the right in English and left in Hebrew. Use the available space to enlarge both marks and separate them from the countdown. Each shows its published status colour and an accessible name. Under each mark sits a short visible caption in the small label type: "Seller" and "Vehicle" in English, "שקיפות" and "הרכב" in Hebrew (Tomer, 13 Dec 2026). The caption applies to every car in the carousel and stays the same when a check is missing. A screen reader hears each badge once, as its status, not the caption as well. The captions do not push the masthead taller than the price and time figures already make it. The shield number conveys the level without implying which disclosure groups were earned. Below them are the existing two actions ("שאלו את הסוכן" and "לכל המכירות"). The lead paragraph goes.
- **RV-4** At the bottom of the photo: one indicator bar per car (the current one in the brand orange) and previous/next buttons, at least 44px. It advances every 5 seconds, pauses on hover, on focus inside it and while the tab is hidden, never advances under `prefers-reduced-motion`, and mirrors the arrows in Hebrew. The cross-fade is off under reduced motion. Reuse the logic already in `Featured.tsx`.
- **RV-5** The separate `Featured` block under the masthead is removed, since the masthead now does its job. The page keeps exactly one `h1`: the current car's name in the masthead, or the hidden page title when there is no car.

### Car page

- **RV-6** Remove the `ColourCheck` box from the car page. Tomer: it is an internal check, and the buyer does not need its result shown on its own. The badges are unchanged.
- **RV-7** The bid box (`PriceBar`) uses its full width: highest bid, time left and number of bids each get their own column with a divider between them, the figures are larger (about 38px for the bid, 24px for the others) and the bid button is wider (about 230px on desktop). On a phone the columns may wrap, and nothing scrolls sideways.
- **RV-8** "Facts verified in documents" (`DocumentFacts` / `GroupedDocumentFacts`) becomes one section, collapsed by default to a single header bar with the title, the document count and a small down arrow.
  - **RV-8.a** Opened, it lists one row per document: the document name, a one-line summary (ellipsis when long) and its own arrow.
  - **RV-8.b** Opening a row shows that document's facts in a 3-column grid (1 on a phone): label, value, and the quote with its page. One row is open at a time. An open row is at most about 150px tall and scrolls inside.
  - **RV-8.c** Fully open with no row open, the section is no taller than one of today's single-document cards.
  - **RV-8.d** The summary line is built from facts the document already has. Pick the 2 to 3 most telling ones per document type (for example the colour and use for a licence, the visit type, mileage and date for an invoice, the claim count for a claims report, the validity for a policy). No new data.
- **RV-9** Q&A (`QuestionsSection`) shows the 3 newest questions first. A small "see more" button under the list shows 3 more, then 5 more, then all the rest. Its label says how many it will add. The header shows "N of M questions". The section is wider: on desktop it takes the content column's full width, about 976px.
- **RV-9.a** Each question shows: the question, who asked and when, the answer, and the first citation under it. When there are more citations, a small toggle ("עוד 2 מקורות" / "2 more sources") shows the rest, and once open it says "פחות מקורות" / "Fewer sources". The answer colours stay as they are now (purple for an answer from the listing's sources, yellow for a seller statement, green for a partial answer, and the dashed assistant note).
- **RV-9.b** Every action a question has today stays: seller reply, edit, remove, translate, report a problem, and the awaiting-replies notice.

### Sign in and sign up (`AuthPage`)

- **RV-10** On desktop, the concept artwork panel is replaced by the TurboBid logo, big and centred in the same space on the page background (about 236px type, the same wordmark as the header, "Bid" in the brand colour). It is one image with the accessible name "TurboBid". On a phone, the panel stays hidden as it is now.

## 2. NFR

| | |
|---|---|
| Layout shift | The carousel's photo box has a fixed aspect ratio; switching cars causes no layout shift |
| Requests | Home makes no extra request: the carousel uses the rank list it already loads. The per-car detail requests for Featured (HM-1.a) are removed |
| Accessibility | Real `<button>`s with `aria-expanded` on every toggle, `aria-label` on the icon-only arrows, keyboard reachable; text contrast at least 4.5:1 |
| Locales | Every new string exists in Hebrew and English (`web/messages`); the layout works in RTL and LTR |
| Phone | At 390px nothing scrolls sideways and every button is at least 44px |

## 3. Interfaces

Web only. Strings in `web/messages/ui/he.json` and `en.json`. No endpoint, contract, event or table change.

## 4. Acceptance criteria

1. **AC-1 (RV-1, RV-2)** Home with live listings shows the first ranked car's real cover in the masthead, never the concept artwork, including when no car has two green badges.
2. **AC-2 (RV-3)** The masthead shows "במכירה עכשיו", the name, year, facts, highest bid and time left of the current car, and its photo links to that car. On each slide, the two marks match the current listing, including its seller colour when the summary omits disclosure groups. Each mark has its caption under it in the page language, on every slide. Check the price, countdown and both captioned icons fit on one line, with no caption clipped or overlapping, in English and Hebrew at phone and desktop widths and beside the open chat.
3. **AC-3 (RV-4)** Next and previous change the car; it advances after 5 seconds; not while hovered; never under reduced motion.
4. **AC-4 (RV-5)** Home has exactly one `h1`, and no separate Featured block.
5. **AC-5 (RV-6)** The car page has no colour check box.
6. **AC-6 (RV-7)** The bid box shows bid, time left and bid count in three columns on desktop.
7. **AC-7 (RV-8)** Document facts are collapsed on load; opening the section lists one row per document; opening a row shows its facts; opening another row closes the first.
8. **AC-8 (RV-9)** With 25 questions, 3 show; "see more" goes 3 → 6 → 11 → 25 and then disappears; the header count follows.
9. **AC-9 (RV-9.a)** A question with 3 citations shows 1 and a "2 more sources" toggle that reveals the other 2.
10. **AC-10 (RV-9.b)** The existing Q&A tests (seller reply, remove, translate) still pass.
11. **AC-11 (RV-10)** Sign in and sign up show the TurboBid logo on desktop and no concept artwork.
12. **AC-12** The signed-in header still shows the notification bell and account menu (existing tests stay green).

## 5. Out of scope

- Mobile-specific redesigns beyond keeping these changes working at 390px.
- Any change to the badges, their colours or the colour check's back-end logic.
- `/sell` and `/me/*` pages.

## 6. Open decisions left to the Builder

- Whether the masthead carousel is a new component or `Featured` refactored into the masthead.
- Exact spacing and type sizes, within the design tokens in `docs/design/`.
- Whether `ConceptArtwork` and its image are deleted, if nothing else uses them after this change.
