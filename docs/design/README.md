# TurboBid

Every claim has a source.

TurboBid is a used-car auction where each listing carries a due-diligence brief. The interface has one job: make it obvious **what is known, how it is known, and what is not known**. It should read like a well-kept inspection sheet, not like an advert.

This is a small first system: colour, type, spacing and radius tokens, and the rules for using them. Components are shadcn/ui, styled with Tailwind from these tokens (spec 023). The look is TurboBid's own. The page layouts below are the standard ones for auction sites, because buyers already know how to read them.

## Principles

1. **The source is part of the claim.** A claim is never shown without its level label and its source line. If there is no room for both, show fewer claims.
2. **Three levels, never blended.** "About this model", "About this car, verified" and "From the seller's documents, not verified" each have a colour, a label and a marker. They are not interchangeable and are never merged into one sentence.
3. **Numbers are facts, so they are set in mono.** Prices, countdowns, mileage, VINs and dates use the mono face with tabular digits.
4. **One loud thing per surface.** `brand` is for the current price and the one primary button of a surface: Find, Ask, Place bid. Nothing else gets it.
5. **Borders, not shadows.** Surfaces are separated by `line` hairlines and a step in surface colour. There are no drop shadows and no gradients, with one exception: the floating chat bar and the answer card above it (see Layouts).
6. **Say what is missing.** Gaps ("No service records uploaded", "No price estimate for this model") get the same visual weight as findings.

## Voice

Plain, specific, calm. Write what was found and where.

| Do | Don't |
|---|---|
| "Owners of 2016 Honda Civic filed 214 complaints about the electrical system." | "This car may have serious electrical problems!" |
| "No recalls found in NHTSA as of 29 Nov 2026." | "Recall-free!" |
| "From the seller's documents, not verified" | "Verified service history" |
| "Not provided. Your question was sent to the seller." | "Sorry, I can't help with that." |
| "Reserve not met" | "Almost there, keep bidding!" |

- Sentence case everywhere except `label` text, which is uppercase.
- No exclamation marks. No urgency copy. The countdown is the only urgency.
- Money: `$14,200`, whole dollars. Mileage: `86,400 mi`. Dates: `29 Nov 2026`. Time left: `2d 4h`, then `02:14:09` in the last 24 hours.
- Never give buy, sell or bid advice in interface copy.

## Colour

All values are in `tokens.json`, for a light and a dark theme. Use the token, never the hex.

**The site is dark only** (spec 020): every visitor gets the dark values, whatever their system setting. The light values stay in `tokens.json` for later.

| Role | Tokens | Rule |
|---|---|---|
| Ground and surfaces | `surface-0`, `surface-1`, `surface-2` | Page on `surface-0`, cards and panels on `surface-1`, quiet fills on `surface-2` |
| Text | `ink`, `ink-muted` | `ink` for content, `ink-muted` for captions and source lines |
| Lines | `line`, `line-strong` | `line` for dividers and card borders; `line-strong` for input and control borders |
| The bid and the primary action | `brand`, `on-brand` | Current price, the one primary button of a surface, countdown in the last hour |
| About this car, verified | `verified`, `verified-tint` | Also "reserve met" and "you are winning" |
| About this model | `model`, `model-tint` | |
| Seller's documents, not verified | `seller`, `seller-tint` | |
| Flags and errors | `flag`, `flag-tint` | Mileage flags, failed checks, form errors, "reserve not met" |

Each level colour is used as text or a marker on its own tint, or on `surface-1`. All of those pairs pass 4.5:1 in both themes.

**Never colour alone.** The three levels and the flag are always carried by a text label and a marker shape as well: a check for verified, a car outline for model, a document for seller, a triangle for flag. The level colours are close in lightness, so the label and marker do the telling apart.

## Type

Three hosted Google faces; nothing to install.

| Family | Face | For |
|---|---|---|
| `display` | Archivo, 700 and 800 | Titles and headings |
| `sans` | IBM Plex Sans, 400 and 600 | Everything people read |
| `mono` | IBM Plex Mono, 500 and 600 | Every number that is a fact |

Styles: `display`, `h1`, `h2`, `body`, `body-sm`, `label`, `price`, `data`. Their sizes are in `tokens.json`. Keep line length under 72 characters for claims and answers.

## Space and shape

- Spacing steps: `space-1` 4, `space-2` 8, `space-4` 16, `space-6` 24, `space-12` 48. Stay on the steps.
- Radii: `radius-sm` for labels and inputs, `radius-md` for buttons and cards, `radius-lg` for photos and dialogs.
- Card: `surface-1`, 1px `line` border, `radius-md`, `space-4` padding. No shadow.
- Content width: 1,200px at most. The reading column for a brief is 720px.

## Iconography

No icon set ships with this system. Use Lucide, outline, 1.5px stroke, 16 or 20px, coloured with the text colour it sits beside. Icons support a label; they never replace one.

## Logo

There is no logo mark. The wordmark is "TurboBid" set in `display` at weight 800, in `ink`, one word with a capital T and B. Do not draw a mark for it.

## Layouts

Spec 020 (`docs/specs/020-web-redesign.md`) has the details of the home page, the car page and the chat bar.

**Home.** A featured car as a photo mosaic, two short rows (ending soon, best documented), then the full list, four across on desktop, with a Filter and a Sort button. A search in the chat bar replaces all three with the matching cars.

**Chat bar.** One rounded input bar with its button inside, floating at the bottom of the window on the home page and on a live car page: `surface-1`, 1px `line-strong`, radius 30px, shadow `0 12px 32px rgb(0 0 0 / 0.6)`. Behind it a haze: `surface-0` fading to transparent, with a 6px backdrop blur. An answer or a notice shows as a thin card just above the bar, with the same shadow.

**Listing card.** Photo on top (4:3, `radius-md`, `surface-2` placeholder when there is none), with a pill on the photo holding the time left and the current price in `brand`. Then the name and year; mileage and gearbox in mono; and the three badge pills, each an icon and a word on its tint. The whole card is the link.

**Listing page.** The title, then the photo mosaic across the full width. Under it a wide column: three shield badges, the price bar, the specs table, the seller's text, then questions and answers; and a narrow sidebar of auctions ending soon. Nothing but the chat bar is pinned.

**Shield badge.** One per check, on the colour's tint: a shield filled with the badge colour, holding a tick (green), a dash (yellow), an X (red) or nothing (grey), then a two-word headline and the first reason. It opens that badge's reasons and sources.

**Price bar.** One row: the high bid first, large, in `brand`; then time left, bid count, "Reserve met" in `verified` or "Reserve not met" in `flag` when there is a reserve, and the primary button at the end. The button opens the amount input, pre-filled with the minimum bid, and the bid history.

**The brief.** A plain-language summary first. Then claims grouped under three headings, in this order: flags, about this car, from the seller's documents, about this model. Each claim is one row: the level label, the sentence in `body`, and a source line in `body-sm` with a link. Then "Missing" and "Not checked" as plain lists with the same weight as the claims.

**Claim row.**

```
[ ABOUT THIS MODEL ]                                   label on model-tint
Owners of 2016 Honda Civic filed 214 complaints        body, ink
about the electrical system. Several report the
infotainment screen going blank while driving.
Source: NHTSA complaints 11345678, 11350021  ↗         body-sm, ink-muted
```

**Questions and answers.** A single question box above the list. Each answer shows who answered: "Answered from the brief and sources" with its source links, or "Answered by the seller, not verified" on `seller-tint`.

**Create a listing.** One column form, then a progress view with the four checks as rows (identity, model, documents, brief), each pending, running, done or failed. A failed check shows its reason and what to change, in `flag` on `flag-tint`.

**Status pill.** `label` text on a tint: live on `verified-tint`, checking on `surface-2`, check failed on `flag-tint`, closed on `surface-2`.

## States

- Focus: 2px `brand` outline with a 2px offset on every interactive element.
- Disabled: `ink-muted` text on `surface-2`, no border change.
- Loading: `surface-2` blocks in the shape of the content. No spinners inside cards.
- Empty: one sentence saying what is absent and, where there is one, the next action.

## What is not here yet

Component code and previews, an icon set, photos, motion. Build screens from the tokens and the rules above.
