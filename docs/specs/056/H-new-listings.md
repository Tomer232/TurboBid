# 056H · New listings for visitors already on the site

Read [the brief](README.md), [delta](requirements.md), [F](F-live-events.md) and [G](G-bid-experience.md). Implements NEW-1–4, U-1, N-1/6–8, W-1/2/8/10, I-2, NF-6/16/26. Course §§3–5, 9.

## Goal and baseline

The existing account bell stores personal events. Add a separate, transient public announcement to the ordinary product. A guest on another auction can discover the newly published Audi even without an account, preferences or permission to send browser notifications.

## Behavior

- Subscribe to G's shared feed at the localized app shell. Default to **All new listings**. I adds **Matches only** and this task includes **Mute**. No questionnaire or sign-in on entry. One notification per eligible first publication per tab session. Dismissal, mute, filtering and account switching do not affect other people.
- Use a compact nonmodal banner containing a cover thumbnail, localized make/model/year, opening price, **View** and Dismiss. Example “Just listed · Audi Q3 · 2024” / “עלה למכירה · Audi Q3 · 2024”. A polite live region announces once. No sound, autofocus, vibration, modal, forced navigation, consent prompt, email or unread-account count. The seller gets the existing publication result without a duplicate public pop-up on their own success screen.
- Keep it visible for 8 s, pause on focus/hover and retain the entry under **Just listed** for 30 min or until closed, whichever comes first. Three publications in 5 s collapse to a count with all three entries accessible. Never cover bid controls, keyboard, permission prompts, chat, seller files or dialogs. Defer during confirmation, focused typing and uploads. Restore one summary afterwards.
- **View** opens the normal localized listing. Preserve search, scroll and draft on Back. If an unsaved flow cannot safely leave, offer to stay. Never submit anything through navigation. An unavailable car has a clear return. The normal inventory and ranking remain independent of announcement mode.
- Feed first load uses a fresh cursor, no historical toast. Populate a pull-open recent list from F for late QR arrivals and people returning from Google. Reconnect de-duplicates by listing ID, summarizes missed items and respects the current filter. Where streaming fails, read recent publications every 5 s while visible, using a deduplicated cursor and bounded incremental responses. Store only cursor, mode, recent IDs and typed criteria within the tab. No new account records.

## Acceptance tests

1. **H1** Same time, six contexts. Guest home, guest on another listing, signed buyer, focused question, confirming bidder and submitting seller. One publication reaches the first three within 2 s p95, deferred contexts get one safe summary, seller sees one success. No form values, focus or scroll lost.
2. **H2** Draft, checking, failed check, rejection, edit, added photo, recheck, repeated live event and closure produce zero new announcements. Publish two distinct IDs for a relisted car at different times and see one each. Catch-up and dismiss survive route/locale changes.
3. **H3** Test muted, cleared, matched and mismatched sessions, burst, expired cursor, closed-before-click, late arrival, browser sleep and outages. A late guest finds the still-live car in two taps without searching. No duplicate stream. No AI call per event.
4. **H4** Verify real 320 px and larger layouts, RTL, keyboard and screen reader semantics. Count personal notifications before and after unrelated public events. No account writes, email or native push.

Builder owns banner placement and accessible recent-list presentation. No special QR cohort, hardcoded car, global carousel takeover or offline alerts.
