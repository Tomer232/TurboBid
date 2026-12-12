# 051e · Compact badge UI on desktop and phone

## Goal and dependencies

Replace the two large boxes with one quiet evidence row in the existing Photo Finish design. Implement [course spec](../../spec.md) §§2–3, W-1 to W-4, W-9, C-12 to C-15, I-6 and [051](../051-disclosure-and-vehicle-history.md) AC-1 to AC-11. Use 051c and 051d contracts. Start in `BadgeTiles`, `ShieldMark`, `BadgeRow`, `BadgeReasons` and `CardBadges`. Keep the existing paper background, typography, spacing tokens, palette and chat controls.

## Buyer view

- **Seller.** Draw exactly three separate strokes forming the shield outline. No outer border, backing tile, check mark or fourth path around them. Physical right = basics, physical left = routine service, top = claims in both languages. Keep small visible breaks. Active groups use the brighter approved green, remaining strokes use a subdued tone. Center one numeral or a dash. If basics are missing, show the neutral dash and list any earned groups in detail. For an unresolved seller conflict use red and clear wording, with earned progress retained in detail.
- **Car.** Pair the existing Car symbol with a short evidence headline. Grey means incomplete information. Yellow and red name a supported finding. Green describes the checked period. Keep the most serious finding visible on the collapsed row. A notice has a separate accessible label.
- **Placement.** On the car page group both controls on a single baseline above the details, with a narrow gap or hairline separator. The two controls are independent buttons. At small widths allow a second line for the headline before shrinking a target or truncating a material warning. On cards keep the symbols and short labels next to the car facts. Do not nest interactive controls inside a listing link or change its navigation.
- **Disclosure.** Expand in document flow. Preserve page position and keyboard focus. Show actual dates, gaps, source categories, notices, reason explanations and the independent-inspection reminder. A user can inspect both sections. A screen reader must hear the level, completed groups, finding and availability of details without relying on colour. Use visible focus, native button behavior and expanded state. No hover-only information.
- **History.** Separate earlier findings from current ownership. Do not link to the old listing. A retained event shows its verified date and type. For a claim of unresolved scope use “Claim recorded · extent unknown” / “נרשמה תביעה · היקף הנזק לא ידוע”. Never label a generic claim an accident.

## Copy and states

Use both UI catalogues and existing locale date and bidi helpers. These examples express meaning. Do not render the code names.

| State | English | עברית |
|---|---|---|
| No basics | Seller disclosure — | גילוי המוכר — |
| Complete | Seller disclosure 3 of 3 | גילוי המוכר 3 מתוך 3 |
| Partial history | Partial vehicle history | היסטוריית רכב חלקית |
| Clear period | No adverse findings in the period checked | לא נמצאו ממצאים חריגים בתקופה שנבדקה |
| Prior documented collision | Collision documented in 2020 | תאונה מתועדת משנת 2020 |
| Service gap | No recent service record | אין תיעוד טיפול עדכני |

For the Audi, show Seller 2 and partial vehicle history. In details show the actual covered period beginning August 2026 and the missing period from July 2024 through July 2026 at the supported precision. Never imply a known incident or identify an insurer.

## Seller view

Show the same buyer preview and a single private list of actions. Each item explains what is missing, the relevant dates, acceptable evidence and the exact potential benefit. Offer one upload control and “I don’t have it” / “אין לי את המסמך”. A dismissed request can be reopened. No credit until recheck succeeds. A recent owner without service sees the unearned segment without a prompt. After the threshold use 051c's explicit choices. Separate correction, replacement and informed acknowledgement from hard blocks. On a stale action refresh the preview and ask for a new decision. Never carry an old acknowledgement to a replacement upload.

## Tests and limits

1. Test 320, 390 and 1280 CSS pixels in both locales, including narrow listing columns beside the 049 conversation. Check no overlap with gallery, bid panel or AI input, no clipping, no horizontal page scroll. Keep controls at least 44 × 44 CSS pixels. Support keyboard, touch, 200% zoom and forced colours.
2. Assert physical segment mapping in RTL and LTR. Test both routes to 2, all levels, dash, red override, notice, missing dates, partial coverage, old event and a long Hebrew title. Verify no raw private identifiers in visible or hidden content.
3. Run mock browser flows for correction, dismiss/reopen, replacement, stale response and a level-only change. Verify buyer and seller displays agree. Test no hydration errors and no extra network request to render a collapsed badge.
4. Zero new AI calls. Use existing UI tokens, interaction primitives and locale catalogues. Builder chooses component split and SVG geometry. No general restyle or seller dashboard redesign.
