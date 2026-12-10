# Spec 044: bid cap, confirm before placing, and the prefilled amount

Amends 002 (B-2.a, the bid route's errors), the listing create and edit routes of 001/021, the sell chat value rules of 024, and the bid box of 010a/020b/039. Everything they say still holds unless this spec changes it.

## 1. Goal

A typing slip can no longer place a bid of millions. The bid route refuses anything above ₪5,000,000, the web form asks the user to confirm the exact amount before any request is sent, and typing into the prefilled field replaces the minimum instead of appending to it. A listing's starting price is held between ₪500 and ₪5,000,000. Implements `docs/spec.md` section 5 (bid row) and the listing page's bid box (W-2, B-6).

## Why (incident, 10 Dec 2026 ~15:15 UTC)

```mermaid
flowchart LR
    F[bid field prefilled<br/>with minimum 23,500] -->|user clicks, caret at the end,<br/>types 100| V[value 23500100]
    V -->|Bid pressed:<br/>one click, no confirm| R[POST /listings/id/bids<br/>amount 23,500,100]
    R -->|schema allows up to 1,000,000,000;<br/>only the minimum is checked| B((real bid of ₪23,500,100<br/>on the demo Kia Niro EX))
```

1. **Root cause.** `BidForm` shows `minimumBid` as the input's value until the user types. Focusing the field puts the caret after the minimum, so typed digits are appended (`23500` + `100`).
2. **No upper bound that means anything.** `BidAmount` in `schemas.py` allows up to 1,000,000,000; the route checks only the minimum.
3. **No second look.** The button places the bid on the first press.

The bid and its side effects were removed by hand the same day.

## 2. Functional requirements

**Maximum bid (B-13, new)**

- **BC-1** The maximum bid is ₪5,000,000, one constant in listing-service. A bid above it (5,000,001 and up) is refused with `422 bid_too_high` and `maximum_bid: 5000000` in the problem body. A bid of exactly 5,000,000 is allowed if it meets the minimum.
- **BC-2** The check runs in the bid route before the listing row is locked or read: it needs no state, so it costs no lock (NF-14). Authentication still comes first (`401` before `422`).
- **BC-3** `bid_too_high` is the code for every amount above the cap that passes the schema. The schema's own bound (`BidAmount`, `le=1_000_000_000`) stays as the input sanity limit and keeps returning `422 validation_error` above it; the web never sends such an amount (BC-5).
- **BC-4** A listing whose minimum bid is above the cap (current price above 4,999,500) takes no more bids: every amount is either `bid_too_low` or `bid_too_high`. No special handling.
- **BC-5** The web form checks the cap before opening the confirm dialog, the same way #213 checks the minimum: `noValidate` stays, no `max` attribute that would bring the browser bubble, our own destructive `Alert` reading "The maximum bid is ₪5,000,000." / "ההצעה המקסימלית היא ₪5,000,000." with the amount formatted by `useFormats().price` inside `<ltr>`. The web keeps the cap as one exported constant next to the form.
- **BC-6** `ProblemMessage` shows the same localized sentence for a `bid_too_high` problem from the API (using `maximum_bid` from the body), so a stale or scripted client still sees our message.

**Confirm before placing (B-14, new)**

- **CF-1** Pressing the form's button (label "Bid" / "הגשת הצעה") with a valid amount (whole number, at least the minimum, at most the cap) opens a modal dialog. No request is sent.
- **CF-2** The dialog's title reads "Confirm your bid of" / "אישור הצעה על סך", and below it the amount in large display type (the Photo Finish price style), formatted with `useFormats().price` (₪, grouping, locale) and isolated LTR inside RTL. Optional one-line description under it naming the car is left to the Builder.
- **CF-3** Two buttons: **Confirm** ("Confirm" / "אישור") places the bid with exactly the amount shown; **Edit** ("Edit" / "עריכה") closes the dialog, sends nothing, and returns focus to the amount field with the typed amount kept.
- **CF-4** Escape, the overlay click and the dialog's close control all act as Edit. Focus is trapped in the dialog while it is open; on open, focus lands on **Edit**, so an accidental Enter does not place a bid. Confirm needs a deliberate press.
- **CF-5** While the request is in flight, Confirm shows the pending label and both buttons are disabled; a second Confirm cannot send a second request. On success the dialog closes and the existing "Your bid of ₪X is the highest." status shows. On a problem (`bid_too_low`, `already_highest_bidder`, `auction_closed`, `bid_too_high`, others) the dialog closes and the existing `ProblemMessage` shows under the form; `bid_too_low` still puts the new minimum in the field (#213 behaviour).
- **CF-6** The amount in the dialog is frozen when it opens. The 5 s poll (B-7) may change the minimum meanwhile; the server decides, and a too-low bid comes back as `bid_too_low` per CF-5.
- **CF-7** Built on the existing shadcn/Radix `Dialog` in `web/src/components/ui/dialog.tsx` and Photo Finish tokens only. Dialog layout follows the document direction (buttons mirror in RTL). Button order: Confirm is the primary (brand) button, Edit the secondary.

**The prefilled amount (B-15, new)**

- **PF-1** The field still shows the minimum until the user types (unchanged). When the field gains focus by any means (click, tap, Tab, or focus returned by Edit when the value is still the prefilled minimum), its whole value is selected, so the first keystroke replaces it. After Edit returns focus with a user-typed amount, the caret goes to the end and the value is kept (the user is correcting their own number).
- **PF-2** No other behaviour of the field changes: the typed value survives the poll, a `bid_too_low` minimum still replaces it.

**Starting price bounds (L-20, new; Tomer, 10 Dec 2026)**

- **SP-1** A listing's starting price is at least ₪500 and at most ₪5,000,000 (the bid cap, BC-1). The two bounds are constants in listing-service next to the bid cap.
- **SP-2** The listing create route and the listing edit route (`PATCH`) refuse a starting price outside the bounds with `422 starting_price_too_low` (body `minimum_starting_price: 500`) or `422 starting_price_too_high` (body `maximum_starting_price: 5000000`), the same problem pattern as `reserve_below_start`. The schema's `Price` bound (`le=1_000_000_000`) stays as the sanity limit.
- **SP-3** The reserve price is held to the same ₪5,000,000 maximum with `422 reserve_price_too_high` (body `maximum_reserve_price: 5000000`): a reserve above the highest possible bid could never be met. Its minimum already follows from `reserve_below_start`.
- **SP-4** Sell chat (spec 024): in `apply_value_rules`, a starting price or reserve outside the bounds, whether the model proposed it from the seller's message or the seller edited the draft value, leaves the draft and becomes a `SellProblem` on its field with the same code, exactly as `reserve_below_start` does today. The draft creation call then cannot carry it, and SP-2 still guards the route.
- **SP-5** Web sell form and the chat's draft values: `web/src/lib/listing-fields.ts` checks both bounds before sending and shows our own field message (no `min`/`max` attributes that bring the browser bubble): "The starting price must be at least ₪500." / "מחיר הפתיחה חייב להיות לפחות ₪500.", "The starting price can be at most ₪5,000,000." / "מחיר הפתיחה יכול להיות לכל היותר ₪5,000,000.", and for the reserve "The reserve price can be at most ₪5,000,000." / "מחיר המינימום יכול להיות לכל היותר ₪5,000,000.". Amounts through `useFormats().price` in `<ltr>`. A server problem with one of these codes lands on its field, as `reserve_below_start` does in `ListingForm`.
- **SP-6** Existing listings are not changed. On 10 Dec all 11 live listings were checked: starting prices run from ₪9,500 to ₪300,000, none outside the bounds. A listing edit that leaves the starting price unchanged is not refused because of it.

**MCP (M-3)**

- **MC-1** The MCP endpoint is read-only and exposes no bid operation (M-3), so it is not changed. Any client that bids goes through the bid route and gets BC-1.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-14 | The cap check adds no query and no lock: it runs before the row lock |
| NF-1 | `bid_too_high` is problem+json like every other code, with `maximum_bid` as an extension field |
| NF-24 | Contract regenerated: `contracts/openapi/listing.json` lists `422 bid_too_high` on `POST /listings/{id}/bids` |
| I-1 to I-5 | Every new string in `web/messages/ui/en.json` and `he.json`; numbers through `useFormats`, isolated LTR; dialog correct in RTL |
| Accessibility | The dialog has an accessible name (its title), the amount is in its description so screen readers read it, focus is trapped, Escape closes as Edit, focus returns to the amount field |

## 4. Interfaces

| Method and path | Change |
|---|---|
| `POST /api/v1/listings/{id}/bids` | New error `422 bid_too_high`, body adds `maximum_bid` (int, whole NIS). All other codes unchanged |
| `POST /api/v1/listings`, `PATCH /api/v1/listings/{id}` | New errors `422 starting_price_too_low` (`minimum_starting_price`), `422 starting_price_too_high` (`maximum_starting_price`), `422 reserve_price_too_high` (`maximum_reserve_price`) |
| Sell chat responses | `SellProblem.code` may also be `starting_price_too_low`, `starting_price_too_high`, `reserve_price_too_high` |

No table, event or migration change. Web: `BidForm` gains the dialog and the focus behaviour; new message keys under `auction` (button, dialog title, Confirm, Edit, maximum error) and `errors.bid_too_high`.

```mermaid
sequenceDiagram
    participant U as User
    participant F as BidForm
    participant D as Confirm dialog
    participant L as listing-service
    U->>F: focus field (value selected), type amount, press Bid
    F->>F: whole number? >= minimum? <= 5,000,000?
    alt invalid
        F-->>U: our Alert (minimum or maximum)
    else valid
        F->>D: open with frozen amount, focus on Edit
        alt Edit / Escape / overlay
            D-->>F: close, focus field, amount kept, nothing sent
        else Confirm
            D->>L: POST bids {amount}
            L-->>D: 201 or problem (incl. 422 bid_too_high)
            D-->>F: close, status or ProblemMessage
        end
    end
```

## 5. Acceptance criteria

Backend (`services/listing/tests/test_bids.py`):

1. **AC-1** A valid bidder sending 6,000,000 on a live listing gets `422` `bid_too_high` with `maximum_bid` 5000000; no bid row, no outbox row, `bid_count` unchanged.
2. **AC-2** 5,000,000 on a live listing with a lower minimum returns `201`. 5,000,001 returns `422 bid_too_high`.
3. **AC-3** No session and an amount of 6,000,000 returns `401 not_authenticated`, not `422`.
4. **AC-4** An amount above 1,000,000,000 still returns `422 validation_error`.
5. **AC-5** The committed `contracts/openapi/listing.json` matches the code (CI check) and lists `bid_too_high` on the bid route.

Starting price (listing-service tests and web unit tests):

- **AC-16** Create with starting price 499 returns `422 starting_price_too_low` with `minimum_starting_price` 500; 500 is accepted. 5,000,001 returns `422 starting_price_too_high`; 5,000,000 is accepted. The same four cases hold on `PATCH` of a draft.
- **AC-17** A reserve of 5,000,001 returns `422 reserve_price_too_high`.
- **AC-18** Sell chat: an agent reply proposing a starting price of 300 leaves `starting_price` unset in the draft and returns a `SellProblem` on `starting_price` with `starting_price_too_low`; the same for 6,000,000 with `starting_price_too_high`.
- **AC-19** Web sell form: a starting price of 300 or of 6,000,000 shows our localized field message in English and Hebrew and sends no request; a server `starting_price_too_low` problem lands on the starting price field.

Web unit (`BidForm.test.tsx`), in English and Hebrew where text is checked:

6. **AC-6** Focusing the prefilled field selects its value; typing `30000` then gives `30000`, not the minimum with `30000` appended.
7. **AC-7** Pressing Bid with 6,000,000 shows "The maximum bid is ₪5,000,000." (and the Hebrew sentence under `he`), opens no dialog, and calls `placeBid` zero times.
8. **AC-8** Pressing Bid with a valid amount opens a dialog whose accessible name is the confirm title and that shows the formatted amount; `placeBid` has not been called.
9. **AC-9** In the dialog, Edit closes it, `placeBid` is not called, the field keeps the typed amount and has focus. Escape does the same.
10. **AC-10** Confirm calls `placeBid` exactly once with the shown amount; a double press still calls it once; on success the dialog closes and the placed status shows.
11. **AC-11** Confirm with the API answering `bid_too_low` closes the dialog, shows the problem, and puts the new minimum in the field. Answering `bid_too_high` shows the localized maximum sentence.
12. **AC-12** On open, focus is on Edit, not Confirm.

Web e2e (Playwright, mock API):

13. **AC-13** On a car page in English and in Hebrew (RTL): type an amount, press Bid, see the dialog with the amount, press Edit; the mock API records no bid request. Then press Bid again and Confirm; exactly one bid request is recorded with that amount.
14. **AC-14** Tab moves only between the dialog's controls while it is open (focus trapped), and Escape closes it with no request recorded.

Live (Architect, after deploy):

15. **AC-15** On https://turbobid.oz-ai.click: the API refuses ₪6,000,000 with `bid_too_high`; the form refuses it with our message; the dialog opens, Edit sends nothing (bid count unchanged); one real minimum bid through Confirm on a demo listing other than the Audi or the Polo is accepted.

## 6. Out of scope

- Changing existing listings that break SP-1 (none do on 10 Dec).
- A per-listing or relative cap (for example a multiple of the current price).
- Bidding from the chat or MCP; neither can bid today.
- Undo or cancelling an accepted bid.

## 7. Left to the Builder

- Where the cap constant lives in listing-service (`auction_rules.py` beside the minimum increment is the obvious place) and in the web.
- How select-on-focus is wired (`onFocus` + `select()`, and handling the mouseup that can clear a selection in some browsers).
- The dialog's exact layout and the optional car-name line, within Photo Finish tokens.
- Test helper structure.
