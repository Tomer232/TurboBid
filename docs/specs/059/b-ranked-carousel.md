# 059B · Seven ranked cars, clickable feature and useful badges

Read the [queue and shared delivery rules](../059-home-and-selling.md) and [ADR 013](../../adr/013-chat-first-selling.md) before starting. They are part of this assignment.

## Goal and starting point

Requests 2 and 4. Course §§3–6, 9. L-9, C-16, W-1/2/9/10, I-1–13, NF-24/26/35. Read 046 RV-1–5, 051 and 058. Inspect `web/src/app/[locale]/page.tsx`, `home/Masthead.tsx`, `home/useCarousel.ts`, `home/ListingRow.tsx`, `card/CarSummary.tsx`, `badges/badge-headline.ts` under components and listing-service `listings.py`, `schemas.py`, `publication.py`. The hero asks for five ranked cars. Only its photo links. Summary badges omit completed groups.

## Requirements and interfaces

- **RC-1** Request up to seven live listings via the existing ranked GET. Keep server order by descending trust rank, then earliest end and stable ID. Exclude closed, expired, deleted or unavailable items. Never substitute bid amount, newest order or a search score. Keep the three-item rank row, search results and ending-soon row unchanged. Do not make seven detail requests. At refresh reconcile by listing ID, clamp missing selections, avoid duplicates and preserve C's pinned ID independently. An expired car disappears from rotation even if close processing is delayed.
- **RC-2** One localized accessible listing link spans the photo, title, year, facts, mileage, gearbox, price, countdown and non-control whitespace in the featured listing. Reuse the stretched link pattern in CarSummary. Keep Ask, browse-all, badges, previous/next and selectors separate operable controls above it. No nested interactive elements or parent click swallowing keyboard or modified-click behavior. Freeze the displayed target from activation start through navigation.
- **RC-3** Retain 5-second rotation, single-item stillness, hover/focus hold, tab visibility handling and reduced motion. Seven 44 px targets plus arrows cannot fit narrow widths. Use previous and next with a visible “3 / 7” position on narrow layouts, all selectors on wide layouts. Never shrink touch targets below 44 px. Mirror direction in Hebrew.
- **RC-4** Expose only current earned groups and actual conflicts or findings on badge hover, keyboard focus and touch activation. Use one to three words **per item**, localized. No missing-group list, denominator, upgrade instructions or sales claims. Preserve the fuller accessible name and existing detail-page evidence. No invented level for unknown or legacy data. Dismiss with Escape, outside tap or blur. A tap on a badge must not navigate or advance the carousel.

| Actual signal | English | Hebrew |
|---|---|---|
| Basics earned | Licence & mileage | רישיון וקילומטראז׳ |
| Service earned | Service records | תיעוד טיפולים |
| Claims earned | Claims history | היסטוריית תביעות |
| Confirmed seller conflict | Evidence conflict | סתירה בנתונים |
| No confirmed group | Unverified | טרם אומת |
| Partial vehicle history | Partial history | היסטוריה חלקית |
| Documented collision | Collision documented | תאונה מתועדת |
| Clear checked period | Checked period clear | התקופה שנבדקה תקינה |
| Unavailable finding | Insufficient evidence | אין מספיק מידע |

For all remaining actual car headline codes use the existing localized short finding, shortened to the same limit. Distinguish pending from absent. Do not infer service versus claims from level 2. Extend the public summary `BadgeColourOut` with optional `completed_groups` from the same published revision as its level. Allowed values are `basics`, `service`, `claims`. For an older summary with only a numbered level, show a generic localized level label. No private actions, document names, coverage details or additional fetches. Apply the same short-label helper wherever compact card badges have a tooltip. Keep full evidence available on detail.

## Acceptance

1. **B1** Fixtures with 0, 1, 3, 5, 7 and 9 candidates, ties, expired leader, deleted selection and rank refresh. Assert exact order, wrap, held timer and unchanged three-card row. Verify the empty state and failed ranked request preserve usable browse/search.
2. **B2** Click each advertised area and verify the displayed ID. Separately click every control. One result per click, no unexpected links. Cover keyboard Enter, swipe/scroll, new tab and a rotation-boundary click.
3. **B3** Distinguish two level-2 fixtures with different completed groups. Test all actual findings, legacy payload, pending, conflict with earned groups, HE/EN, keyboard and touch. Verify no seller-only field in serialized browse/find data and no extra API fan-out.
4. **B4** Run `web/e2e/home.spec.ts`, `two-badges.spec.ts`, `disclosure.spec.ts`, find and listing publication tests. Validate 320, 390, 1199, 1200 and 1366 px, no sideways scroll, hidden CTA or moved targets.

## Bounds and scope

Zero AI calls. Tooltip and controls respond within 150 ms. Keep cover preload to the first car. No ranking-formula, badge evaluation or layout redesign. Builder chooses responsive breakpoint and tooltip primitive from existing UI components.
