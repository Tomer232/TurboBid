## Scope

Inputs: baseline `rendered-controls.json` (SHA-256 `70dfb61a601583b8afadd8640ae87c44dd15ae7d2fc72adae474f3e24e8eb885`); supplement `supplement-controls.json` (SHA-256 `479fca8b8840af45419c8b2eb3dc1e5ed4281d82b784b642a1abd6bbc987d1b8`). Raw records stay outside Git.

Baseline (the archived run; these denominators exclude the supplement):

- Page states recorded: 654 = 510 initial loads + 144 click attempts.
- Click attempts: 118 reached a state, 26 failed (26 where the action does not exist for that role or width, 0 unexpected). 8 of the successful clicks reached a different control than the state name says (see [Clicked states](#clicked-states)).
- Observed states used below: 628 (510 initial + 118 clicked). The 26 failed attempts are excluded: their 716 visible controls are the unchanged initial page and are already counted there.
- Visible controls in observed states: 9762. Matched to exactly one row: 9762.

Supplement (states a plain load cannot reach, from `collect-controls.mjs --supplement`):

- Records: 28 from 1 file(s): 28 reached their state, 0 failed. Visible controls in reached states: 723, matched to exactly one row: 723.

Both sets:

- Ambiguous: 0. Unmatched: 0. Matched through an uncertain mapping: 0.
- Inventory rows: 129. Rules: 90 for 90 rows. Presence assertions: 128 = 124 on baseline states + 4 on supplementary states.

## Row IDs not in the inventory
None: every rule, assertion and reason names a row in demo-l-controls.md.

## Ambiguous controls (accepted by more than one row's rule; credited to none)
None.

## Unmatched visible controls
None.

## Uncertain mappings (matched, but the inventory does not name this control)
- HM3 vs HM8: these records predate the collector's `dataAttributes` field, so the masthead cover is told from a card by DOM order (the listing link right after the masthead's `#all-auctions` anchor). The per-state HM3 tally under the presence assertions checks that this finds exactly one cover on every home page that shows the masthead.

## Presence assertions
Each row must render on every observed record in scope (both locales; listed widths, else 320–1366). Rows a role cannot have are not asserted. “Absent” rows must not render there. A state with no observed record is “not observed”, never a pass. Supplementary rows also check where the control leads or what the stub answered.

| Route / state | Roles | Widths | Rows | Records | Result |
|---|---|---|---|---|---|
| home/initial | G B S | all | H1 H3 H8 | 30 | pass |
| home/initial | G B S | 320, 390 | H4 | 12 | pass |
| home/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| home/initial | G | all | H9 | 10 | pass |
| home/initial | B S | all | H10 H16 | 20 | pass |
| closed/initial | G B S | all | H1 H3 H8 | 30 | pass |
| closed/initial | G B S | 320, 390 | H4 | 12 | pass |
| closed/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| closed/initial | G | all | H9 | 10 | pass |
| closed/initial | B S | all | H10 H16 | 20 | pass |
| listing-live/initial | G B S | all | H1 H3 H8 | 30 | pass |
| listing-live/initial | G B S | 320, 390 | H4 | 12 | pass |
| listing-live/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| listing-live/initial | G | all | H9 | 10 | pass |
| listing-live/initial | B S | all | H10 H16 | 20 | pass |
| listing-ending/initial | G B S | all | H1 H3 H8 | 30 | pass |
| listing-ending/initial | G B S | 320, 390 | H4 | 12 | pass |
| listing-ending/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| listing-ending/initial | G | all | H9 | 10 | pass |
| listing-ending/initial | B S | all | H10 H16 | 20 | pass |
| listing-sold/initial | G B S | all | H1 H3 H8 | 30 | pass |
| listing-sold/initial | G B S | 320, 390 | H4 | 12 | pass |
| listing-sold/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| listing-sold/initial | G | all | H9 | 10 | pass |
| listing-sold/initial | B S | all | H10 H16 | 20 | pass |
| listing-unknown/initial | G B S | all | H1 H3 H8 | 30 | pass |
| listing-unknown/initial | G B S | 320, 390 | H4 | 12 | pass |
| listing-unknown/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| listing-unknown/initial | G | all | H9 | 10 | pass |
| listing-unknown/initial | B S | all | H10 H16 | 20 | pass |
| sell/initial | G B S | all | H1 H3 H8 | 30 | pass |
| sell/initial | G B S | 320, 390 | H4 | 12 | pass |
| sell/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| sell/initial | G | all | H9 | 10 | pass |
| sell/initial | B S | all | H10 H16 | 20 | pass |
| seller-draft/initial | G B S | all | H1 H3 H8 | 30 | pass |
| seller-draft/initial | G B S | 320, 390 | H4 | 12 | pass |
| seller-draft/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| seller-draft/initial | G | all | H9 | 10 | pass |
| seller-draft/initial | B S | all | H10 H16 | 20 | pass |
| seller-check-failed/initial | G B S | all | H1 H3 H8 | 30 | pass |
| seller-check-failed/initial | G B S | 320, 390 | H4 | 12 | pass |
| seller-check-failed/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| seller-check-failed/initial | G | all | H9 | 10 | pass |
| seller-check-failed/initial | B S | all | H10 H16 | 20 | pass |
| seller-checking/initial | G B S | all | H1 H3 H8 | 30 | pass |
| seller-checking/initial | G B S | 320, 390 | H4 | 12 | pass |
| seller-checking/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| seller-checking/initial | G | all | H9 | 10 | pass |
| seller-checking/initial | B S | all | H10 H16 | 20 | pass |
| seller-live/initial | G B S | all | H1 H3 H8 | 30 | pass |
| seller-live/initial | G B S | 320, 390 | H4 | 12 | pass |
| seller-live/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| seller-live/initial | G | all | H9 | 10 | pass |
| seller-live/initial | B S | all | H10 H16 | 20 | pass |
| me-listings/initial | G B S | all | H1 H3 H8 | 30 | pass |
| me-listings/initial | G B S | 320, 390 | H4 | 12 | pass |
| me-listings/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| me-listings/initial | G | all | H9 | 10 | pass |
| me-listings/initial | B S | all | H10 H16 | 20 | pass |
| me-bids/initial | G B S | all | H1 H3 H8 | 30 | pass |
| me-bids/initial | G B S | 320, 390 | H4 | 12 | pass |
| me-bids/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| me-bids/initial | G | all | H9 | 10 | pass |
| me-bids/initial | B S | all | H10 H16 | 20 | pass |
| me-notifications/initial | G B S | all | H1 H3 H8 | 30 | **H1 missing** on buyer he all widths · buyer en all widths · seller he all widths · seller en all widths; **H3 missing** on buyer he all widths · buyer en all widths · seller he all widths · seller en all widths; **H8 missing** on buyer he all widths · buyer en all widths · seller he all widths · seller en all widths. Known cause: F13: on the mock, /me/notifications crashes into Next's default error page, which has no site header |
| me-notifications/initial | G B S | 320, 390 | H4 | 12 | **H4 missing** on buyer he 320, 390 · buyer en 320, 390 · seller he 320, 390 · seller en 320, 390. Known cause: F13: on the mock, /me/notifications crashes into Next's default error page, which has no site header |
| me-notifications/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | **H5 missing** on buyer he 768, 1280, 1366 · buyer en 768, 1280, 1366 · seller he 768, 1280, 1366 · seller en 768, 1280, 1366; **H6 missing** on buyer he 768, 1280, 1366 · buyer en 768, 1280, 1366 · seller he 768, 1280, 1366 · seller en 768, 1280, 1366; **H7 missing** on buyer he 768, 1280, 1366 · buyer en 768, 1280, 1366 · seller he 768, 1280, 1366 · seller en 768, 1280, 1366. Known cause: F13: on the mock, /me/notifications crashes into Next's default error page, which has no site header |
| me-notifications/initial | G | all | H9 | 10 | pass |
| me-notifications/initial | B S | all | H10 H16 | 20 | **H10 missing** on all; **H16 missing** on all. Known cause: F13: on the mock, /me/notifications crashes into Next's default error page, which has no site header |
| sign-in/initial | G B S | all | H1 H3 H8 | 30 | pass |
| sign-in/initial | G B S | 320, 390 | H4 | 12 | pass |
| sign-in/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| sign-in/initial | G | all | H9 | 10 | pass |
| sign-in/initial | B S | all | H10 H16 | 20 | pass |
| sign-up/initial | G B S | all | H1 H3 H8 | 30 | pass |
| sign-up/initial | G B S | 320, 390 | H4 | 12 | pass |
| sign-up/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| sign-up/initial | G | all | H9 | 10 | pass |
| sign-up/initial | B S | all | H10 H16 | 20 | pass |
| unknown/initial | G B S | all | H1 H3 H8 | 30 | pass |
| unknown/initial | G B S | 320, 390 | H4 | 12 | pass |
| unknown/initial | G B S | 768, 1280, 1366 | H5 H6 H7 | 18 | pass |
| unknown/initial | G | all | H9 | 10 | pass |
| unknown/initial | B S | all | H10 H16 | 20 | pass |
| home/initial | G B S | all | H2 HM1 HM2 HM3 HM4 HM5 HM7 HM8 HM9 HM11 CV1 CV2 CV4 CV5 CV8 | 30 | pass |
| closed/initial | G B S | all | HM8 HM9 | 30 | pass |
| listing-live/initial | G | all | LS1 LS2 LS6 LS8 LS13 LS16 AU1 H2 AU2 CV1 CV3 CV8 | 10 | pass |
| listing-live/initial | B | all | LS1 LS2 LS6 LS8 LS13 LS16 AU1 H2 AU3 LS10 LS11 CV1 CV3 CV8 | 10 | pass |
| listing-live/initial | S | all | LS1 LS2 LS6 LS8 LS13 LS16 AU1 LS10 SR14 absent CV15 | 10 | pass |
| listing-ending/initial | G B S | all | LS6 LS8 LS13 AU1 | 30 | pass |
| listing-sold/initial | G B S | all | LS1 LS6 LS13 AU1 | 30 | pass |
| listing-sold/initial | B S | all | absent CV15 | 20 | pass |
| listing-unknown/initial | G B S | all | H21 | 30 | pass |
| unknown/initial | G B S | all | H21 | 30 | pass |
| sell/initial | B S | all | SL9 | 20 | pass |
| sell/initial | G | all | AC1 AC2 | 10 | pass |
| seller-draft/initial | G | all | AC1 AC2 | 10 | pass |
| seller-live/initial | G | all | AC1 AC2 | 10 | pass |
| me-listings/initial | G | all | AC1 AC2 | 10 | pass |
| me-bids/initial | G | all | AC1 AC2 | 10 | pass |
| me-notifications/initial | G | all | AC1 AC2 | 10 | pass |
| seller-draft/initial | S | all | SR1 SR2 SR5 SR8 | 10 | pass |
| seller-check-failed/initial | S | all | SR1 SR2 SR5 SR8 | 10 | pass |
| seller-live/initial | S | all | SR2 SR5 SR6 SR11 SR12 | 10 | pass |
| me-listings/initial | S | all | AC5 AC6 SR14 | 10 | pass |
| me-listings/initial | B | all | AC7 | 10 | pass |
| me-bids/initial | B | all | AC8 | 10 | pass |
| me-notifications/initial | B S | all | AC9 | 20 | **AC9 missing** on all. Known cause: F13: on the mock, /me/notifications crashes into Next's default error page, which has no site header |
| sign-in/initial | G | all | AC1 AC2 | 10 | pass |
| sign-up/initial | G | all | AC3 | 10 | pass |
| home/menu-open | G B S | 390 | H5 H6 H7 | 6 | pass |
| home/filter-open | G B S | all | HM10 | 12 | pass |
| home/sort-open | G B S | all | HM11 | 12 | pass |
| home/account-open | B S | all | H17 H18 | 8 | pass |
| home/bell-open | B S | all | H11 H14 | 8 | pass |
| home/find-results | G B S | all | HM15 HM16 HM8 CV8 | 12 | pass |
| home/camera-open | G B S | all | CV6 | 12 | pass |
| listing-live/bid-open | B | all | AU5 | 4 | pass |
| listing-live/bid-confirm | B | all | AU6 | 4 | pass |
| listing-live/badges-open | G B S | all | LS6 | 12 | pass |
| listing-live/photos-open | G B S | all | LS3 LS4 | 12 | pass |
| listing-live/chat-open | G B | all | CV10 CV11 CV8 | 8 | pass |
| listing-live/chat-open | G B | 390 | CV14 | 4 | pass |
| home/owner-ask-open | S | 390, 1366 | CV15 | 4 | pass |
| home/closed-car-open-chat | G B | 390, 1366 | CV15 | 8 | pass |
| home/bell-failed | B S | 390, 1366 | H15 | 8 | pass |
| home/bell-retried | B S | 390, 1366 | absent H15 | 8 | pass |

- Baseline states: 119 of 124 pass. 5 fail with a known, recorded cause, 0 fail without one, 0 not observed.
- Supplementary states: 4 of 4 pass. 0 fail with a known, recorded cause, 0 fail without one, 0 not observed.

HM3 cover links per observed baseline home page (the masthead shows one cover; find results replace the masthead):
- account-open: 1 cover on 8 pages
- bell-open: 1 cover on 8 pages
- camera-open: 1 cover on 12 pages
- filter-open: 1 cover on 12 pages
- find-results: 0 covers on 12 pages
- initial: 1 cover on 30 pages
- menu-open: 1 cover on 6 pages
- sort-open: 1 cover on 12 pages

## Row coverage
Observed means at least one visible control matched the row in an observed state. “Supplement only” means no baseline record showed it. Roles are checked against the row's Roles column (G B S; L counts as B).

| Row | Status | Visible occurrences (baseline + supplement) | Routes / states | Roles seen | Note |
|---|---|---|---|---|---|
| H1 | observed | 608 + 28 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | G B S |  |
| H2 | observed | 172 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/find-results, home/initial, home/menu-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open | G B S |  |
| H3 | observed | 608 + 28 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | G B S |  |
| H4 | observed | 258 + 14 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | G B S |  |
| H5 | observed | 356 + 14 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | G B S |  |
| H6 | observed | 356 + 14 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | G B S |  |
| H7 | observed | 356 + 14 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | G B S |  |
| H8 | observed | 608 + 28 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | G B S |  |
| H9 | observed | 204 + 4 | closed/initial, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | G |  |
| H10 | observed | 404 + 24 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | B S |  |
| H11 | observed | 8 + 16 | home/bell-failed, home/bell-open, home/bell-retried | B S |  |
| H12 | unobserved | 0 | — | — | needs notifications; the mock has no notifications route |
| H13 | unobserved | 0 | — | — | needs notifications; the mock has no notifications route |
| H14 | observed | 8 + 16 | home/bell-failed, home/bell-open, home/bell-retried | B S |  |
| H15 | observed, supplement only | 0 + 8 | home/bell-failed | B S | renders only after a rejected recent-notifications request: supplementary state home/bell-failed (stubbed 503). The baseline mock answers that request with a 200 profile, so the baseline cannot show it |
| H16 | observed | 404 + 24 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/closed-car-open-chat, home/filter-open, home/find-results, home/initial, home/menu-open, home/owner-ask-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, listing-unknown/initial, me-bids/initial, me-listings/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial, unknown/initial | B S |  |
| H17 | observed | 24 | home/account-open | B S |  |
| H18 | observed | 8 | home/account-open | B S |  |
| H19 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| H20 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| H21 | observed | 60 | listing-unknown/initial, unknown/initial | G B S |  |
| HM1 | observed | 88 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM2 | observed | 88 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM3 | observed | 88 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM4 | observed | 176 + 32 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM5 | observed | 176 + 32 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM6 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| HM7 | observed | 176 + 32 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM8 | observed | 582 + 96 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/find-results, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM9 | observed | 118 + 16 | closed/initial, home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM10 | observed | 84 | home/filter-open | G B S |  |
| HM11 | observed | 112 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/initial, home/menu-open, home/sort-open | G B S |  |
| HM12 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| HM13 | unobserved | 0 | — | — | needs a fixture with no live cars |
| HM14 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| HM15 | observed | 48 | home/find-results | G B S |  |
| HM16 | observed | 12 | home/find-results | G B S |  |
| HM17 | unobserved | 0 | — | — | needs a clarification turn in find; the collector's one query got plain results |
| HM18 | unobserved | 0 | — | — | the collector's one find query returned two cars, too few for “more matches” |
| HM19 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| CV1 | observed | 176 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/find-results, home/initial, home/menu-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open | G B S |  |
| CV2 | observed | 100 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/find-results, home/initial, home/menu-open, home/sort-open | G B S |  |
| CV3 | observed | 76 | listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open | G B |  |
| CV4 | observed | 100 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/find-results, home/initial, home/menu-open, home/sort-open | G B S |  |
| CV5 | observed | 100 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/find-results, home/initial, home/menu-open, home/sort-open | G B S |  |
| CV6 | observed | 36 | home/camera-open | G B S | partly: only the camera-unavailable fallback is reachable headless; Take photo, Use photo and Retake are not |
| CV7 | unobserved | 0 | — | — | needs a notice card (an error or refusal) in the chat bar |
| CV8 | observed | 176 + 16 | home/account-open, home/bell-failed, home/bell-open, home/bell-retried, home/camera-open, home/filter-open, home/find-results, home/initial, home/menu-open, home/sort-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open | G B S |  |
| CV9 | unobserved | 0 | — | — | needs two cars opened in one conversation |
| CV10 | observed | 8 + 12 | home/closed-car-open-chat, home/owner-ask-open, listing-live/chat-open | G B S |  |
| CV11 | observed | 8 + 12 | home/closed-car-open-chat, home/owner-ask-open, listing-live/chat-open | G B S |  |
| CV12 | unobserved | 0 | — | — | needs a search turn in an open conversation |
| CV13 | unobserved | 0 | — | — | needs an answered question turn in the conversation |
| CV14 | observed | 8 + 12 | home/closed-car-open-chat, home/owner-ask-open, listing-live/chat-open | G B S |  |
| CV15 | observed, supplement only | 0 + 12 | home/closed-car-open-chat, home/owner-ask-open | G B S | renders only in an open conversation's transcript: supplementary states home/owner-ask-open and home/closed-car-open-chat. Absent on direct entry with the chat closed, as the inventory states |
| CV16 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| CV17 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| LS1 | observed | 272 + 14 | home/closed-car-open-chat, home/owner-ask-open, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial | G B S |  |
| LS2 | observed | 74 + 2 | home/owner-ask-open, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open | G B S |  |
| LS3 | observed | 24 | listing-live/photos-open | G B S |  |
| LS4 | observed | 12 | listing-live/photos-open | G B S |  |
| LS5 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| LS6 | observed | 288 + 12 | home/closed-car-open-chat, home/owner-ask-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial, seller-live/initial | G B S |  |
| LS7 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| LS8 | observed | 134 + 6 | home/closed-car-open-chat, home/owner-ask-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial | G B S |  |
| LS9 | unobserved | 0 | — | — | the fixture listings have too few questions for “more questions” |
| LS10 | observed | 74 + 2 | home/owner-ask-open, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open | G B S |  |
| LS11 | observed | 130 + 5 | home/owner-ask-open, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, me-listings/initial | B S |  |
| LS12 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| LS13 | observed | 164 + 10 | home/closed-car-open-chat, home/owner-ask-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial | G B S |  |
| LS14 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| LS15 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| LS16 | observed | 134 + 6 | home/closed-car-open-chat, home/owner-ask-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial | G B S |  |
| AU1 | observed | 134 + 6 | home/closed-car-open-chat, home/owner-ask-open, listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, listing-sold/initial | G B S |  |
| AU2 | observed | 34 | listing-ending/initial, listing-live/badges-open, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open | G |  |
| AU3 | observed | 38 | listing-ending/initial, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open | B |  |
| AU4 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AU5 | observed | 16 | listing-live/bid-confirm, listing-live/bid-open | B |  |
| AU6 | observed | 8 | listing-live/bid-confirm | B |  |
| AU7 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AU8 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AU9 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AU10 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AU11 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| SL1 | unobserved | 0 | — | — | state not reached by the collector's routes and clicks |
| SL2 | unobserved | 0 | — | — | state not reached by the collector's routes and clicks |
| SL3 | unobserved | 0 | — | — | state not reached by the collector's routes and clicks |
| SL4 | unobserved | 0 | — | — | state not reached by the collector's routes and clicks |
| SL5 | unobserved | 0 | — | — | state not reached by the collector's routes and clicks |
| SL6 | unobserved | 0 | — | — | state not reached by the collector's routes and clicks |
| SL7 | unobserved | 0 | — | — | state not reached by the collector's routes and clicks |
| SL8 | unobserved | 0 | — | — | state not reached by the collector's routes and clicks |
| SL9 | observed | 40 | sell/initial | B S |  |
| SL10 | unobserved | 0 | — | — | renders after a plate lookup; the collector does not submit one |
| SL11 | unobserved | 0 | — | — | renders after a plate lookup; the collector does not submit one |
| SL12 | unobserved | 0 | — | — | renders after a plate lookup; the collector does not submit one |
| SL13 | unobserved | 0 | — | — | renders after a plate lookup; the collector does not submit one |
| SL14 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| SL15 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| SR1 | observed | 20 | seller-check-failed/initial, seller-draft/initial | S |  |
| SR2 | observed | 70 | seller-check-failed/initial, seller-draft/initial, seller-live/initial | S |  |
| SR3 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| SR4 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| SR5 | observed | 30 | seller-check-failed/initial, seller-draft/initial, seller-live/initial | S |  |
| SR6 | observed | 40 | seller-live/initial | S |  |
| SR7 | unobserved | 0 | — | — | needs a slow or failed check refresh |
| SR8 | observed | 20 | seller-check-failed/initial, seller-draft/initial | S |  |
| SR9 | unobserved | 0 | — | — | no fixture listing has an open badge action |
| SR10 | unobserved | 0 | — | — | no fixture listing is in mileage review |
| SR11 | observed | 10 | seller-live/initial | S |  |
| SR12 | observed | 10 | seller-live/initial | S |  |
| SR13 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| SR14 | observed | 218 + 12 | home/owner-ask-open, listing-live/badges-open, listing-live/bid-confirm, listing-live/bid-open, listing-live/chat-open, listing-live/initial, listing-live/photos-open, me-listings/initial | B S |  |
| SR15 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| ER1 | observed | 40 | me-notifications/initial | B S |  |
| AC1 | observed | 330 | me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial | G B S |  |
| AC2 | observed | 140 | me-bids/initial, me-listings/initial, me-notifications/initial, sell/initial, seller-check-failed/initial, seller-checking/initial, seller-draft/initial, seller-live/initial, sign-in/initial, sign-up/initial | G B S |  |
| AC3 | observed | 120 | sign-up/initial | G B S |  |
| AC4 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AC5 | observed | 120 | me-listings/initial | S |  |
| AC6 | observed | 10 | me-listings/initial | S |  |
| AC7 | observed | 10 | me-listings/initial | B |  |
| AC8 | observed | 20 | me-bids/initial | B |  |
| AC9 | unobserved | 0 | — | — | the mock has no notifications route, so /me/notifications crashes into ER1 |
| AC10 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AN1 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AN2 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AN3 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |
| AN4 | unobserved | 0 | — | — | text, behaviour or absence: no rendered control to match |

Observed 72 (70 in the baseline, 2 only in the supplement), unobserved with a stated reason 57, unobserved without one 0. Rows seen for a role the inventory does not list: 0.

## Visible controls per route and role (initial state, HE / EN at 390 and 1366 px)
| Route | Role | HE 390 | EN 390 | HE 1366 | EN 1366 | HTTP | Final path |
|---|---|---|---|---|---|---|---|
| home | guest | 28 | 28 | 30 | 30 | 200 | /en |
| home | buyer | 29 | 29 | 31 | 31 | 200 | /en |
| home | seller | 29 | 29 | 31 | 31 | 200 | /en |
| closed | guest | 7 | 7 | 9 | 9 | 200 | /en?status=closed |
| closed | buyer | 8 | 8 | 10 | 10 | 200 | /en?status=closed |
| closed | seller | 8 | 8 | 10 | 10 | 200 | /en?status=closed |
| listing-live | guest | 19 | 19 | 25 | 25 | 200 | /en/listings/{id} |
| listing-live | buyer | 25 | 24 | 31 | 30 | 200 | /en/listings/{id} |
| listing-live | seller | 24 | 23 | 30 | 29 | 200 | /en/listings/{id} |
| listing-ending | guest | 16 | 16 | 18 | 18 | 200 | /en/listings/{id} |
| listing-ending | buyer | 17 | 17 | 19 | 19 | 200 | /en/listings/{id} |
| listing-ending | seller | 12 | 12 | 14 | 14 | 200 | /en/listings/{id} |
| listing-sold | guest | 13 | 13 | 15 | 15 | 200 | /en/listings/{id} |
| listing-sold | buyer | 14 | 14 | 16 | 16 | 200 | /en/listings/{id} |
| listing-sold | seller | 14 | 14 | 16 | 16 | 200 | /en/listings/{id} |
| listing-unknown | guest | 6 | 6 | 8 | 8 | 404 | /en/listings/{id} |
| listing-unknown | buyer | 7 | 7 | 9 | 9 | 404 | /en/listings/{id} |
| listing-unknown | seller | 7 | 7 | 9 | 9 | 404 | /en/listings/{id} |
| sell | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in?next=%2Fsell |
| sell | buyer | 8 | 8 | 10 | 10 | 200 | /en/sell |
| sell | seller | 8 | 8 | 10 | 10 | 200 | /en/sell |
| seller-draft | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in?next=%2Fsell%2F{id} |
| seller-draft | buyer | 6 | 6 | 8 | 8 | 200 | /en/sell/{id} |
| seller-draft | seller | 10 | 10 | 12 | 12 | 200 | /en/sell/{id} |
| seller-check-failed | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in?next=%2Fsell%2F{id} |
| seller-check-failed | buyer | 6 | 6 | 8 | 8 | 200 | /en/sell/{id} |
| seller-check-failed | seller | 11 | 11 | 13 | 13 | 200 | /en/sell/{id} |
| seller-checking | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in?next=%2Fsell%2F{id} |
| seller-checking | buyer | 6 | 6 | 8 | 8 | 200 | /en/sell/{id} |
| seller-checking | seller | 6 | 6 | 8 | 8 | 200 | /en/sell/{id} |
| seller-live | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in?next=%2Fsell%2F{id} |
| seller-live | buyer | 6 | 6 | 8 | 8 | 200 | /en/sell/{id} |
| seller-live | seller | 19 | 19 | 21 | 21 | 200 | /en/sell/{id} |
| me-listings | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in?next=%2Fme%2Flistings |
| me-listings | buyer | 7 | 7 | 9 | 9 | 200 | /en/me/listings |
| me-listings | seller | 22 | 23 | 24 | 25 | 200 | /en/me/listings |
| me-bids | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in?next=%2Fme%2Fbids |
| me-bids | buyer | 8 | 8 | 10 | 10 | 200 | /en/me/bids |
| me-bids | seller | 6 | 6 | 8 | 8 | 200 | /en/me/bids |
| me-notifications | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in?next=%2Fme%2Fnotifications |
| me-notifications | buyer | 2 | 2 | 2 | 2 | 200 | /en/me/notifications |
| me-notifications | seller | 2 | 2 | 2 | 2 | 200 | /en/me/notifications |
| sign-in | guest | 9 | 9 | 11 | 11 | 200 | /en/sign-in |
| sign-in | buyer | 10 | 10 | 12 | 12 | 200 | /en/sign-in |
| sign-in | seller | 10 | 10 | 12 | 12 | 200 | /en/sign-in |
| sign-up | guest | 10 | 10 | 12 | 12 | 200 | /en/sign-up |
| sign-up | buyer | 11 | 11 | 13 | 13 | 200 | /en/sign-up |
| sign-up | seller | 11 | 11 | 13 | 13 | 200 | /en/sign-up |
| unknown | guest | 6 | 6 | 8 | 8 | 404 | /en/no-such-page |
| unknown | buyer | 7 | 7 | 9 | 9 | 404 | /en/no-such-page |
| unknown | seller | 7 | 7 | 9 | 9 | 404 | /en/no-such-page |

## Clicked states
| Route / state | Role | Locale | Width | Result |
|---|---|---|---|---|
| home / menu-open | guest | he | 390 | 31 visible controls |
| home / filter-open | guest | he | 390 | 35 visible controls |
| home / sort-open | guest | he | 390 | 30 visible controls |
| home / account-open | guest | he | 390 | failed as expected: a guest has no account menu |
| home / bell-open | guest | he | 390 | failed as expected: a guest has no bell |
| home / find-results | guest | he | 390 | 18 visible controls |
| home / camera-open | guest | he | 390 | 31 visible controls |
| listing-live / bid-open | guest | he | 390 | 19 visible controls; no Place bid, so the click opened the bid history (AU1) instead |
| listing-live / bid-confirm | guest | he | 390 | failed as expected: no bid form for a guest or for the owner |
| listing-live / badges-open | guest | he | 390 | 19 visible controls |
| listing-live / photos-open | guest | he | 390 | 22 visible controls |
| listing-live / chat-open | guest | he | 390 | 12 visible controls |
| home / menu-open | guest | he | 1366 | failed as expected: the menu button is hidden at ≥700 px |
| home / filter-open | guest | he | 1366 | 37 visible controls |
| home / sort-open | guest | he | 1366 | 32 visible controls |
| home / account-open | guest | he | 1366 | failed as expected: a guest has no account menu |
| home / bell-open | guest | he | 1366 | failed as expected: a guest has no bell |
| home / find-results | guest | he | 1366 | 20 visible controls |
| home / camera-open | guest | he | 1366 | 33 visible controls |
| listing-live / bid-open | guest | he | 1366 | 25 visible controls; no Place bid, so the click opened the bid history (AU1) instead |
| listing-live / bid-confirm | guest | he | 1366 | failed as expected: no bid form for a guest or for the owner |
| listing-live / badges-open | guest | he | 1366 | 25 visible controls |
| listing-live / photos-open | guest | he | 1366 | 28 visible controls |
| listing-live / chat-open | guest | he | 1366 | 27 visible controls |
| home / menu-open | guest | en | 390 | 31 visible controls |
| home / filter-open | guest | en | 390 | 35 visible controls |
| home / sort-open | guest | en | 390 | 30 visible controls |
| home / account-open | guest | en | 390 | failed as expected: a guest has no account menu |
| home / bell-open | guest | en | 390 | failed as expected: a guest has no bell |
| home / find-results | guest | en | 390 | 18 visible controls |
| home / camera-open | guest | en | 390 | 31 visible controls |
| listing-live / bid-open | guest | en | 390 | 19 visible controls; no Place bid, so the click opened the bid history (AU1) instead |
| listing-live / bid-confirm | guest | en | 390 | failed as expected: no bid form for a guest or for the owner |
| listing-live / badges-open | guest | en | 390 | 19 visible controls |
| listing-live / photos-open | guest | en | 390 | 22 visible controls |
| listing-live / chat-open | guest | en | 390 | 12 visible controls |
| home / menu-open | guest | en | 1366 | failed as expected: the menu button is hidden at ≥700 px |
| home / filter-open | guest | en | 1366 | 37 visible controls |
| home / sort-open | guest | en | 1366 | 32 visible controls |
| home / account-open | guest | en | 1366 | failed as expected: a guest has no account menu |
| home / bell-open | guest | en | 1366 | failed as expected: a guest has no bell |
| home / find-results | guest | en | 1366 | 20 visible controls |
| home / camera-open | guest | en | 1366 | 33 visible controls |
| listing-live / bid-open | guest | en | 1366 | 25 visible controls; no Place bid, so the click opened the bid history (AU1) instead |
| listing-live / bid-confirm | guest | en | 1366 | failed as expected: no bid form for a guest or for the owner |
| listing-live / badges-open | guest | en | 1366 | 25 visible controls |
| listing-live / photos-open | guest | en | 1366 | 28 visible controls |
| listing-live / chat-open | guest | en | 1366 | 27 visible controls |
| home / menu-open | buyer | he | 390 | 32 visible controls |
| home / filter-open | buyer | he | 390 | 36 visible controls |
| home / sort-open | buyer | he | 390 | 31 visible controls |
| home / account-open | buyer | he | 390 | 33 visible controls |
| home / bell-open | buyer | he | 390 | 31 visible controls |
| home / find-results | buyer | he | 390 | 19 visible controls |
| home / camera-open | buyer | he | 390 | 32 visible controls |
| listing-live / bid-open | buyer | he | 390 | 27 visible controls |
| listing-live / bid-confirm | buyer | he | 390 | 29 visible controls |
| listing-live / badges-open | buyer | he | 390 | 25 visible controls |
| listing-live / photos-open | buyer | he | 390 | 28 visible controls |
| listing-live / chat-open | buyer | he | 390 | 13 visible controls |
| home / menu-open | buyer | he | 1366 | failed as expected: the menu button is hidden at ≥700 px |
| home / filter-open | buyer | he | 1366 | 38 visible controls |
| home / sort-open | buyer | he | 1366 | 33 visible controls |
| home / account-open | buyer | he | 1366 | 35 visible controls |
| home / bell-open | buyer | he | 1366 | 33 visible controls |
| home / find-results | buyer | he | 1366 | 21 visible controls |
| home / camera-open | buyer | he | 1366 | 34 visible controls |
| listing-live / bid-open | buyer | he | 1366 | 33 visible controls |
| listing-live / bid-confirm | buyer | he | 1366 | 35 visible controls |
| listing-live / badges-open | buyer | he | 1366 | 31 visible controls |
| listing-live / photos-open | buyer | he | 1366 | 34 visible controls |
| listing-live / chat-open | buyer | he | 1366 | 33 visible controls |
| home / menu-open | buyer | en | 390 | 32 visible controls |
| home / filter-open | buyer | en | 390 | 36 visible controls |
| home / sort-open | buyer | en | 390 | 31 visible controls |
| home / account-open | buyer | en | 390 | 33 visible controls |
| home / bell-open | buyer | en | 390 | 31 visible controls |
| home / find-results | buyer | en | 390 | 19 visible controls |
| home / camera-open | buyer | en | 390 | 32 visible controls |
| listing-live / bid-open | buyer | en | 390 | 26 visible controls |
| listing-live / bid-confirm | buyer | en | 390 | 28 visible controls |
| listing-live / badges-open | buyer | en | 390 | 24 visible controls |
| listing-live / photos-open | buyer | en | 390 | 27 visible controls |
| listing-live / chat-open | buyer | en | 390 | 13 visible controls |
| home / menu-open | buyer | en | 1366 | failed as expected: the menu button is hidden at ≥700 px |
| home / filter-open | buyer | en | 1366 | 38 visible controls |
| home / sort-open | buyer | en | 1366 | 33 visible controls |
| home / account-open | buyer | en | 1366 | 35 visible controls |
| home / bell-open | buyer | en | 1366 | 33 visible controls |
| home / find-results | buyer | en | 1366 | 21 visible controls |
| home / camera-open | buyer | en | 1366 | 34 visible controls |
| listing-live / bid-open | buyer | en | 1366 | 32 visible controls |
| listing-live / bid-confirm | buyer | en | 1366 | 34 visible controls |
| listing-live / badges-open | buyer | en | 1366 | 30 visible controls |
| listing-live / photos-open | buyer | en | 1366 | 33 visible controls |
| listing-live / chat-open | buyer | en | 1366 | 32 visible controls |
| home / menu-open | seller | he | 390 | 32 visible controls |
| home / filter-open | seller | he | 390 | 36 visible controls |
| home / sort-open | seller | he | 390 | 31 visible controls |
| home / account-open | seller | he | 390 | 33 visible controls |
| home / bell-open | seller | he | 390 | 31 visible controls |
| home / find-results | seller | he | 390 | 19 visible controls |
| home / camera-open | seller | he | 390 | 32 visible controls |
| listing-live / bid-open | seller | he | 390 | 24 visible controls; no Place bid, so the click opened the bid history (AU1) instead |
| listing-live / bid-confirm | seller | he | 390 | failed as expected: no bid form for a guest or for the owner |
| listing-live / badges-open | seller | he | 390 | 24 visible controls |
| listing-live / photos-open | seller | he | 390 | 27 visible controls |
| listing-live / chat-open | seller | he | 390 | failed as expected: the owner's car has no chat bar |
| home / menu-open | seller | he | 1366 | failed as expected: the menu button is hidden at ≥700 px |
| home / filter-open | seller | he | 1366 | 38 visible controls |
| home / sort-open | seller | he | 1366 | 33 visible controls |
| home / account-open | seller | he | 1366 | 35 visible controls |
| home / bell-open | seller | he | 1366 | 33 visible controls |
| home / find-results | seller | he | 1366 | 21 visible controls |
| home / camera-open | seller | he | 1366 | 34 visible controls |
| listing-live / bid-open | seller | he | 1366 | 30 visible controls; no Place bid, so the click opened the bid history (AU1) instead |
| listing-live / bid-confirm | seller | he | 1366 | failed as expected: no bid form for a guest or for the owner |
| listing-live / badges-open | seller | he | 1366 | 30 visible controls |
| listing-live / photos-open | seller | he | 1366 | 33 visible controls |
| listing-live / chat-open | seller | he | 1366 | failed as expected: the owner's car has no chat bar |
| home / menu-open | seller | en | 390 | 32 visible controls |
| home / filter-open | seller | en | 390 | 36 visible controls |
| home / sort-open | seller | en | 390 | 31 visible controls |
| home / account-open | seller | en | 390 | 33 visible controls |
| home / bell-open | seller | en | 390 | 31 visible controls |
| home / find-results | seller | en | 390 | 19 visible controls |
| home / camera-open | seller | en | 390 | 32 visible controls |
| listing-live / bid-open | seller | en | 390 | 23 visible controls; no Place bid, so the click opened the bid history (AU1) instead |
| listing-live / bid-confirm | seller | en | 390 | failed as expected: no bid form for a guest or for the owner |
| listing-live / badges-open | seller | en | 390 | 23 visible controls |
| listing-live / photos-open | seller | en | 390 | 26 visible controls |
| listing-live / chat-open | seller | en | 390 | failed as expected: the owner's car has no chat bar |
| home / menu-open | seller | en | 1366 | failed as expected: the menu button is hidden at ≥700 px |
| home / filter-open | seller | en | 1366 | 38 visible controls |
| home / sort-open | seller | en | 1366 | 33 visible controls |
| home / account-open | seller | en | 1366 | 35 visible controls |
| home / bell-open | seller | en | 1366 | 33 visible controls |
| home / find-results | seller | en | 1366 | 21 visible controls |
| home / camera-open | seller | en | 1366 | 34 visible controls |
| listing-live / bid-open | seller | en | 1366 | 29 visible controls; no Place bid, so the click opened the bid history (AU1) instead |
| listing-live / bid-confirm | seller | en | 1366 | failed as expected: no bid form for a guest or for the owner |
| listing-live / badges-open | seller | en | 1366 | 29 visible controls |
| listing-live / photos-open | seller | en | 1366 | 32 visible controls |
| listing-live / chat-open | seller | en | 1366 | failed as expected: the owner's car has no chat bar |

## Supplementary states
Every record from the supplement files, with what the collector observed. The bell states run behind a labelled stub of the bell's recent list only; the unread count and /me/notifications still reach the shared mock, so F13 is not masked.

| Route / state | Role | Locale | Width | Final path | Result |
|---|---|---|---|---|---|
| home / owner-ask-open | seller | he | 390 | /he/listings/{id} | 11 visible controls; conversation open, chat bar 0 |
| home / owner-ask-open | seller | he | 1366 | /he/listings/{id} | 33 visible controls; conversation open, chat bar 0 |
| home / owner-ask-open | seller | en | 390 | /en/listings/{id} | 11 visible controls; conversation open, chat bar 0 |
| home / owner-ask-open | seller | en | 1366 | /en/listings/{id} | 32 visible controls; conversation open, chat bar 0 |
| home / closed-car-open-chat | guest | he | 390 | /he/listings/{id} | 10 visible controls; conversation open, chat bar 0; transcript brought forward with the Chat switch (CV14) |
| home / closed-car-open-chat | guest | he | 1366 | /he/listings/{id} | 18 visible controls; conversation open, chat bar 0 |
| home / closed-car-open-chat | guest | en | 390 | /en/listings/{id} | 10 visible controls; conversation open, chat bar 0; transcript brought forward with the Chat switch (CV14) |
| home / closed-car-open-chat | guest | en | 1366 | /en/listings/{id} | 18 visible controls; conversation open, chat bar 0 |
| home / closed-car-open-chat | buyer | he | 390 | /he/listings/{id} | 11 visible controls; conversation open, chat bar 0; transcript brought forward with the Chat switch (CV14) |
| home / closed-car-open-chat | buyer | he | 1366 | /he/listings/{id} | 19 visible controls; conversation open, chat bar 0 |
| home / closed-car-open-chat | buyer | en | 390 | /en/listings/{id} | 11 visible controls; conversation open, chat bar 0; transcript brought forward with the Chat switch (CV14) |
| home / closed-car-open-chat | buyer | en | 1366 | /en/listings/{id} | 19 visible controls; conversation open, chat bar 0 |
| home / bell-failed | buyer | he | 390 | /he | 32 visible controls; stub answered [503] |
| home / bell-failed | buyer | he | 1366 | /he | 34 visible controls; stub answered [503] |
| home / bell-failed | buyer | en | 390 | /en | 32 visible controls; stub answered [503] |
| home / bell-failed | buyer | en | 1366 | /en | 34 visible controls; stub answered [503] |
| home / bell-failed | seller | he | 390 | /he | 32 visible controls; stub answered [503] |
| home / bell-failed | seller | he | 1366 | /he | 34 visible controls; stub answered [503] |
| home / bell-failed | seller | en | 390 | /en | 32 visible controls; stub answered [503] |
| home / bell-failed | seller | en | 1366 | /en | 34 visible controls; stub answered [503] |
| home / bell-retried | buyer | he | 390 | /he | 31 visible controls; stub answered [503,200]; empty list shown after Retry |
| home / bell-retried | buyer | he | 1366 | /he | 33 visible controls; stub answered [503,200]; empty list shown after Retry |
| home / bell-retried | buyer | en | 390 | /en | 31 visible controls; stub answered [503,200]; empty list shown after Retry |
| home / bell-retried | buyer | en | 1366 | /en | 33 visible controls; stub answered [503,200]; empty list shown after Retry |
| home / bell-retried | seller | he | 390 | /he | 31 visible controls; stub answered [503,200]; empty list shown after Retry |
| home / bell-retried | seller | he | 1366 | /he | 33 visible controls; stub answered [503,200]; empty list shown after Retry |
| home / bell-retried | seller | en | 390 | /en | 31 visible controls; stub answered [503,200]; empty list shown after Retry |
| home / bell-retried | seller | en | 1366 | /en | 33 visible controls; stub answered [503,200]; empty list shown after Retry |

Stub: bell recent list (GET /users/me/notifications?page=1&page_size=5): first request 503 problem, then 200 empty page.

## Sideways overflow (scrollWidth − clientWidth > 0)
- home/initial · buyer he 320: 6px
- closed/initial · buyer he 320: 6px
- listing-live/initial · buyer he 320: 6px
- listing-ending/initial · buyer he 320: 6px
- listing-sold/initial · buyer he 320: 6px
- listing-unknown/initial · buyer he 320: 6px
- sell/initial · buyer he 320: 6px
- seller-draft/initial · buyer he 320: 6px
- seller-check-failed/initial · buyer he 320: 6px
- seller-checking/initial · buyer he 320: 6px
- seller-live/initial · buyer he 320: 6px
- me-listings/initial · buyer he 320: 6px
- me-bids/initial · buyer he 320: 6px
- sign-in/initial · buyer he 320: 6px
- sign-up/initial · buyer he 320: 6px
- unknown/initial · buyer he 320: 6px
- home/initial · seller he 320: 6px
- closed/initial · seller he 320: 6px
- listing-live/initial · seller he 320: 6px
- listing-ending/initial · seller he 320: 6px
- listing-sold/initial · seller he 320: 6px
- listing-unknown/initial · seller he 320: 6px
- sell/initial · seller he 320: 6px
- seller-draft/initial · seller he 320: 6px
- seller-check-failed/initial · seller he 320: 6px
- seller-checking/initial · seller he 320: 6px
- seller-live/initial · seller he 320: 6px
- me-listings/initial · seller he 320: 6px
- me-bids/initial · seller he 320: 6px
- sign-in/initial · seller he 320: 6px
- sign-up/initial · seller he 320: 6px
- unknown/initial · seller he 320: 6px

## Console errors
- 30× listing-unknown/initial · Failed to load resource: the server responded with a status of 404 (Not Found)
- 30× unknown/initial · Failed to load resource: the server responded with a status of 404 (Not Found)
- 20× me-notifications/initial · pageerror: Cannot read properties of undefined (reading 'length')
- 10× closed/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× home/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× listing-ending/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× listing-live/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× listing-sold/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× listing-unknown/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× me-bids/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× me-listings/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× me-notifications/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× sell/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× seller-check-failed/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× seller-check-failed/initial · Failed to load resource: the server responded with a status of 404 (Not Found)
- 10× seller-checking/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× seller-checking/initial · Failed to load resource: the server responded with a status of 404 (Not Found)
- 10× seller-draft/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× seller-live/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× sign-in/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× sign-up/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 10× unknown/initial · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 9× seller-draft/initial · Failed to load resource: the server responded with a status of 404 (Not Found)
- 8× [supplement] home/bell-failed · Failed to load resource: the server responded with a status of 503 (Service Unavailable)
- 8× [supplement] home/bell-retried · Failed to load resource: the server responded with a status of 503 (Service Unavailable)
- 4× [supplement] home/closed-car-open-chat · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× home/account-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× home/bell-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× home/camera-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× home/filter-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× home/find-results · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× home/menu-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× home/sort-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× listing-live/badges-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× listing-live/bid-confirm · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× listing-live/bid-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× listing-live/chat-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 4× listing-live/photos-open · Failed to load resource: the server responded with a status of 401 (Unauthorized)
- 1× seller-draft/initial · Failed to load resource: the server responded with a status of 500 (Internal Server Error)

## Visible targets under 44×44 CSS px at 390 px, by checklist row
Smallest box per row across both locales, observed baseline states only (supplementary states follow below the table). Under 40 px is marked; 40–43 px is a near miss. A card title link that stretches over its card (HM8, LS13) is measured as the text box, so it is listed but its real target is the card. `?` is an unmatched or ambiguous control.

| Row | Smallest | Example name | Occurrences |
|---|---|---|---|
| AU1 | 14×44 **under 40** | 2 היסטוריית הצעות | 38 |
| H11 | 18×18 **under 40** | סגירת ההתראות | 4 |
| AC2 | 134×20 **under 40** | Create an account | 28 |
| AC7 | 66×20 **under 40** | Sell a car | 2 |
| SR12 | 144×20 **under 40** | See the public page | 2 |
| H14 | 87×21 **under 40** | לכל ההתראות | 4 |
| AC5 | 212×25 **under 40** | מאזדה 3 שמורה, טסט עד מאי | 12 |
| AC6 | 358×25 **under 40** | מאזדה 3 שמורה, טסט עד מאי | 2 |
| AC8 | 212×25 **under 40** | מאזדה 3 שמורה, טסט עד מאי | 4 |
| H17 | 166×25 **under 40** | המודעות שלי | 12 |
| H18 | 166×25 **under 40** | יציאה | 4 |
| HM10 | 32×25 **under 40** | ניקוי | 6 |
| HM7 | 89×25 **under 40** | לכל הרשימה : מסתיימות בקרוב | 76 |
| LS11 | 41×25 **under 40** | תרגום | 46 |
| HM15 | 28×28 **under 40** | הסרת הסינון עד ‏100,000 ‏₪ | 24 |
| H3 | 136×29 **under 40** | TurboBid | 160 |
| HM8 | 191×29 **under 40** | TOYOTA COROLLA 2021 | 246 |
| LS13 | 191×29 **under 40** | TOYOTA COROLLA 2021 | 44 |
| ER1 | 67×32 **under 40** | Reload | 8 |
| CV4 | 36×36 **under 40** | צירוף תמונה של לוחית הרישוי או של רישיון הרכב | 44 |
| CV5 | 36×36 **under 40** | צילום תמונה | 44 |
| LS2 | 128×36 **under 40** | כל התמונות (5) | 26 |
| H4 | 40×40 | תפריט | 160 |
| HM11 | 79×40 | מיון | 50 |
| HM9 | 84×40 | סינון | 44 |
| H1 | 109×41 | דילוג לתוכן | 160 |
| H2 | 176×41 | דילוג לשורת החיפוש | 66 |
| LS16 | 324×41 | פרטי רישום לאימות | 38 |
| H10 | 42×42 | התראות | 108 |
| H16 | 42×42 | Avi Buyer | 108 |
| H9 | 75×42 | כניסה | 52 |
| H5 | 358×43 | מכירות | 6 |
| H6 | 358×43 | מכירת רכב | 6 |
| H7 | 358×43 | מכירות שהסתיימו | 6 |

Rows under 44×44 at 390 px only in supplementary states: CV15 113×21 (under 40) “ניהול המודעה שלך”, 6×
