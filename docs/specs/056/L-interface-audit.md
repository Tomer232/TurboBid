# 056L · Every visible action earns its place

Read [the brief](README.md) and [delta](requirements.md). Implements UX-1–4, W-1–6/8–13, I-1–13, B-14/15, NF-1/26. Course §§2, 3, 5, 9.

## Goal and baseline

Audit the complete ordinary product, preserving Photo Finish, bilingual behavior and specs 039, 046, 049, 051 and 053. The chat currently has introductory paragraphs, summary explanations and repeated saved-draft instructions. Several surfaces share controls and error states. Inventory what actually renders before removing anything.

## Required audit deliverable

Start from the [13 December inventory](../../audit/demo-l-controls.md). Record observed, unobserved, ambiguous and inapplicable rows separately. A match only shows that a control was present. Exercise its outcome separately. Recheck all role combinations after integration, including leader, outbid and seller. Keep raw captures local.

| Findings | Implementation owner and retest |
|---|---|
| F1–2, A6 | Demo D owns private preview and deliberate publication. Preserve a single clear path to citations. Verify existing signed Q&A separately from guest return. |
| F3–5, A4, A8 | Demo F/G handle stream loss, pending close, leader and outbid, and distinguish opening the bid panel from confirmation in Hebrew. H/I own banners and preferences. 061D/G handle personal count and list failures without implying a known zero. |
| F6–8, F12 | Demo B exercises both sign-in methods, protected return, language and the guest session probe. Check query, text, focus and cancellation. |
| F9, A1, A7 | 061E checks viewer and carousel. Test opening the ordinary public listing link in a clean guest session. 057 ST-AC-6–8 covers translating public questions and replies. |
| F10–11, F13–14 | 059H/I own chat cutover. 061D owns the header. 061F owns seller-route recovery. 061G owns notifications and localized errors. 061H verifies overflow. |
| A2–3, A5, C1–13 | L checks that actionable errors remain recoverable, effective hit areas are usable, clearing a conversation is deliberate, and copy is concise in both languages. Preserve required disclosures and distinguish reserve from minimum bid. Keep proposed wording separate from approved copy. |

For each clickable, tappable or keyboard-triggered action record route, viewport, locale, role/state, visible/accessibility name, purpose, expected result or endpoint, pending/disabled/error behavior, actual result, decision (keep, combine, move, remove, fix), test ID and evidence. Include icon-only controls, links, menus, tabs, empty states and dynamic controls. Automate the comparison of the rendered interactive inventory to the checklist. Explain differences. Counting the table rows below is insufficient.

| Area | Exercise at minimum |
|---|---|
| Entry and header | QR and direct link, logo, language, auth, account menu, logout, back/forward, mobile menu, unavailable page |
| Home | Carousel/manual changes, car cards, badge details, sort, filter, remove, paging, empty, reset, lookup |
| Conversation | Enter/send, attach, camera, cancel, clarification, suggested alternative, refine, history, collapse, reopen, change car, tab switch, retry |
| Listing | Gallery, counter, next/previous, zoom where present, close, badge segments, evidence, quote, source, translated text, seller statement, published Q&A, share |
| Auction | Current price, time, history, minimum, edit, confirm, cancel, outbid, reconnect, disabled, pending close and all terminal outcomes |
| Sell | Chat and form, camera/file picker, every field, reserve, duration, edit language, save, resume, cover, upload/remove/retry, submit, seller actions, corrections, rechecks |
| Account | Both auth methods, failed return, My listings, My bids, waiting questions and replies, notification list, read/unread, deep links |
| Public announcements | Banner, grouping, dismiss, recent list, preferences, mute, clear, alert click with an unsaved draft |

## Copy and interaction requirements

- One visually dominant next action per task. Use existing hierarchy, attractive car imagery, spacious amounts, compact badges and clear outcomes. Remove duplicate headings, implementation details, decorative filler, redundant status labels and dead shortcuts. Put secondary facts behind a labeled expansion. Preserve conspicuous material findings, uncertainty, draft visibility, bid confirmation, source access and recovery instructions. Keep required account and evidence notices concise.
- Examples for the localization review are “What's your plate number?” / “מה מספר הרכב?”, “Review your listing” / “בדיקת המודעה”, “Add photos” / “הוספת תמונות”, “Draft saved” / “הטיוטה נשמרה”. Only say “Sent to the seller” after actual delivery to the queue. Avoid English fragments, raw rule names, ISO timestamps, internal errors and backend service names in both locales.
- Protect typed work, scroll and focus across Back, locale, failed requests and overlays. Keep chat and auction accessible with software keyboard and safe areas. Full names and amounts remain readable in RTL. No page-level sideways scroll. Icon controls have an accessible name and visible focus. Touch targets aim for 44×44 CSS px. Support keyboard, Escape, reduced motion, screen reader live status and 200% zoom.
- The shared laptop uses the real buyer page. At 1366×768 and 1280×720 a viewer can locate car, current bid, time and auction action without a tour. Keep price and activity legible while sharing. No demo-only UI.

## Acceptance and scope

1. **L1** Exercise guest, signed buyer, seller, current leader and outbid roles on every relevant row. Zero unclassified controls, broken destinations, no-ops, exposed private actions, double effects or unexplained disabled states. Every removed capability has an equivalent path or an explicit owner decision.
2. **L2** Capture visual and behavior checks at 320, 390, 768, 1280 and 1366 px in HE and EN. Test actual iOS Safari, Android Chrome and laptop Chrome. Include empty, loading, error, long name, maximum price and populated states. No overlap, clipped CTA, obscured field, jumpy card or stuck overlay.
3. **L3** Three first-time testers each find their car, inspect a source and reach bid confirmation unprompted. At least one completes a listing with prepared photos. Record elapsed time, pauses, backtracks and misunderstood labels. Fix any blocked journey and repeat.
4. **L4** Provide before/after evidence for each material removal, automatic regression coverage for core journeys and manual checks for physical devices. Visible interaction feedback ≤200 ms. No added API/model calls purely for copy. Zero unexpected console errors on required paths.

Builder owns copy, hierarchy and web-only fixes after feature branches settle. Product behavior, API changes, new visual identity and removal of required functionality require separate decisions.
