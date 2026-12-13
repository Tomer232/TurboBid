# 058: Find results: see every match, and mark the best one

Tomer, 13 Dec 2026. Amends [015](015-find-me-a-car.md) FB-5, FB-7, FC-2 and [020](020-web-redesign.md) HM-16, CD-5. Requirement Q-11.

## 1. Goal

A search returns the best five matches and stops, so a buyer with 30 matching cars cannot reach the other 25, and the heading says "5 cars match". Nothing on the page says which of the five is the best one. After this spec the buyer sees how many cars really match, opens the rest with one button under the five, and sees the top match at a glance.

```mermaid
flowchart LR
    C[candidates, blended order<br/>up to 200] --> R[results: ranks 1 to 5]
    C --> M[more: ranks 6 to N]
    R --> G[grid: 5 cards<br/>card 1 = top match, gold glow]
    M -->|"button: Show N more matches"| G
```

## 2. FR

### listing-service

- **SA-1** `POST /api/v1/listings/find` gains `more`: the exact matches after the first five, in the same blended order (FB-5), each the same `{listing, why}` object as `results`. `results` keeps its meaning and its limit of five. Together they are every candidate of FB-3, so at most 200.
- **SA-2** `more` is empty whenever `results` has fewer than five entries, and in every case where `results` is empty (clarification, sell intent, no candidates).
- **SA-3** The trust-only fallbacks (FB-8, and the live re-read in `find_cars`) order `more` the same way they order `results`.
- **SA-4** `find_requests.result_ids` still stores only the ids in `results`. No table change.

### web

- **SA-5** The results heading (HM-16) counts `results` plus `more`.
- **SA-6** When `more` is not empty, one button sits under the five cards, centred, its text an ICU plural on `count`, the length of `more`: en one "Show # more match", other "Show # more matches"; he one "הצגת רכב מתאים נוסף", other "הצגת # רכבים מתאימים נוספים". It uses the existing `Button` component.
- **SA-7** Pressing it appends the cards of `more` to the same grid, in API order, each with its "why" line, and removes the button. Keyboard focus moves to the first appended card's link. No request is made.
- **SA-8** A new search, a removed chip or "Back to all auctions" starts collapsed again.
- **SA-9** Top match: when there are at least two cards, the first card carries a gold glow around its frame and the label "Top match" / "ההתאמה הטובה ביותר". The label is text, so the mark does not depend on colour. With one result there is no mark. The mark stays on the first card after SA-7.
- **SA-10** The glow uses the new `top-pick` token ([tokens.json](../design/tokens.json)) through the token generator: the card's 1px frame in `top-pick` plus a soft outer shadow of the same colour. No hard-coded colour in a component. It must not shift the card's size or the grid, and the violet focus ring stays visible on top of it.
- **SA-11** Both strings in both catalogues (I-1); RTL correct in Hebrew (I-3).

## 3. NFR

| | |
|---|---|
| Latency | No extra model or agent-service call. The find route's p95 budget of 015 holds |
| Cost | Unchanged: `more` is built from the ranking the request already has |
| Failure | Nothing new: when `results` can be returned, `more` can |
| Accessibility | The button is a `button` with its count in its name; the top-match label is read with the card; glow contrast is decoration only |

## 4. Interfaces

| Method and path | Change |
|---|---|
| `POST /api/v1/listings/find` | `200` body gains `more: [{listing, why}]`, default `[]` |

`contracts/openapi/listing.json` is regenerated in the same PR. The web type `FindOut` and the web mock API follow.

## 5. Acceptance criteria

1. **AC-1 (SA-1, SA-3)** With 8 matching live listings and agent-service mocked, `results` holds ranks 1 to 5 and `more` ranks 6 to 8, in one continuous blended order, each with a "why" line. With card ranking failing, both follow trust order.
2. **AC-2 (SA-2)** With 4 matches `more` is `[]`. A clarification and a sell intent return `more: []`.
3. **AC-3 (SA-4)** The stored `result_ids` are the five ids of `results`.
4. **AC-4 (SA-5, SA-6)** With 5 results and 3 more (API mocked), the heading says 8, five cards show, and the button's name carries 3. With `more` empty there is no button.
5. **AC-5 (SA-7)** Pressing the button shows 8 cards in API order, each with its "why" line, removes the button, moves focus to the sixth card's link and sends no request.
6. **AC-6 (SA-8)** A second search that also returns `more` starts with five cards and the button.
7. **AC-7 (SA-9)** With two or more cards only the first carries the top-match label, before and after SA-7; with one card none does. Both locales.
8. **AC-8 (SA-10, SA-11)** The first card's frame and shadow resolve to the `top-pick` token; the I-13 page test passes for the results state in both locales.

## 6. Out of scope

Paging `more` from the server, sorting or filtering inside the results, a "show fewer" control, a top-match mark on browse cards or on the car page, changing the ranking.

## 7. Left to the Builder

The glow's blur and spread, where on the card the label sits, how `find_cars` builds both lists (one `results()` call or two), test layout.
