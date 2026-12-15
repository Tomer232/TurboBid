# 065A · Buy and Sell navigation and first turn

## Goal

Open the right workspace on the first action. Preserve the buyer’s view while the answer loads. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies —. Scope is web shell.

## Functional requirements and interfaces

W-1/2/13, Q-14, DJ-1. Each paragraph below is required.

Primary navigation is logo, מכירה / Sell and קנייה / Buy. Keep account, sign-in, language and existing destinations accessible through secondary controls. Logo and Buy return to unfiltered live home with bottom input. End active seller context without deleting a saved draft. Clear target, pending amount and previous filters. Sell opens full-screen even before a plate. Preserve deep links and Back.

Replace the second-turn threshold in web/src/lib/conversation.ts and shell/provider behavior. Capture the pre-layout view synchronously at submit. First valid buyer message opens split view immediately with one pending turn. Keep results usable. Narrow screens use existing switchable panes with results accessible on arrival. Recognized sale opens full-screen and transfers original words once. Ignore late replies after switching.

Web-only events for Sell with optional initial words, Buy reset and submit with unique turn ID and view generation. B supplies seller content, G attaches snapshot and H routes. No API change.

## Follow-up 065L: header and titles (approved 15 Dec 2026)

- Buy and Sell are bold and sit at the header's true horizontal centre from 768px, whatever the logo and the account controls measure. The current link keeps its ink underline. Below 768px they stay behind the menu button. Neither side overlaps the links.
- The header has one icon-only bell, named התראות / Notifications. It replaces the Just listed button. A guest's bell opens the Just listed list (the banner mode, the watch and the cars) under the heading Notifications. A signed-in visitor's bell opens their recent notifications, with the Just listed section beneath. Its name adds the unread count and the number of cars just listed, and its badge shows their sum. The banner's Show all opens it.
- Listing titles never show the [064](../064-presentation-disclosure.md) stage marker (` · Demo S<n>/3`, ` · הדמיה S<n>/3`) on any reader surface: hero, cards, detail, notifications, Just listed, the seller's and buyer's own pages. Only that exact ending is removed, at display time. Stored titles, the 064 gating, the badges, the disclosure and the descriptions are unchanged.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

A1. From published status press Buy. Hold network, submit once and see listings and chat before response. Empty submit does nothing. Error keeps retry. Check desktop Hebrew and narrow English.

A2. Sell button, typed sale, double Enter, Back, locale switch and late replies never duplicate or resurrect turns.

## Out of scope and open implementation decisions

No restyling or intent parser. Builder chooses component boundaries.
