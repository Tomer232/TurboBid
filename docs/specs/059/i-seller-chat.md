# 059I · Complete selling inside chat and retire the navigation tab

Read the [queue and shared delivery rules](../059-home-and-selling.md) and [ADR 013](../../adr/013-chat-first-selling.md) before starting. They are part of this assignment.

## Goal and baseline

Requests 6 and 9. Course §§3–6, 8–9. W-3–5/10–13, L-1–9/11/13–20, Q-16–20, D-1–4/14–17, C-20, U-4, I-1–13, NF-2/8/12/24/26/28. Depends on E–H. Read [Demo K](../056/K-selling.md) for device checks and [J2](../056/J2-gallery-gate.md) for publication readiness. Inspect web `header/MainNav.tsx`, `sell-chat/SellChat.tsx`, `ChatListingFiles.tsx`, `SellSummary.tsx`, `seller/ListingFiles.tsx`, `DocumentConsent.tsx`, `SubmitListing.tsx`, `useSellerListing.ts`, `SellerListingView.tsx` and the account's My listings routes. The chat currently embeds the old upload panel and redirects to the owner page on submit.

## Interaction specification

**SC-1** One full conversational surface with the actual chat input, a compact vehicle identity, a visible save state, an evolving preview and one active question. Earlier answers remain editable. Use the existing design tokens, focus treatment and bilingual direction. Keep actual upload controls inline at the relevant message. No wall of fields, repeated intro, technical status prose, fabricated progress or second wizard. Preserve access to earlier corrections without losing the current file queue.

| Step | English / Hebrew copy | Action and saved result |
|---|---|---|
| Confirm | Sell this car / מכירת הרכב | H's preview and explicit sign-in boundary. Save the private draft first. |
| Gallery | Add car photos / הוספת תמונות הרכב | Camera, Choose files, Later. Thumbnail per file, progress, reorder, approved exterior cover, retry, remove and replace. |
| Mileage | Current mileage? / מה הקילומטראז׳ הנוכחי? | Type or photograph dashboard. Label dated last-test value separately. Confirm a readable suggestion. Allow manual entry if reading fails. |
| Price | Starting price? / מה מחיר הפתיחה? | Numeric input with ₪. Preserve exact whole shekels. |
| Reserve | Set a reserve? / לקבוע מחיר שמור? | Set privately, skip or edit later. Concise explanation on demand. Never in buyer preview. |
| Duration | How long? / לכמה זמן? | 10 min, 1 hour, 24 hours, 7 days, 30 days. Preserve custom end through an inline date/time control with current server bounds. |
| Evidence | More evidence builds confidence. / מסמכים מחזקים אמון. | Offer licence, dashboard if missing, service records and claims history. Camera, Files or Later for each, plus Later for all. Keep required document disclosure close to the picker. |
| Preview | Ready to publish? / לפרסם את המודעה? | Show actual photo, automatic title, mileage, opening amount, duration and description. Edit controls, private seller summary, missing requirements and Save draft. |
| Checks | Checking your listing… / בודקים את המודעה… | Authoritative status, progress and correction in chat. Reconnect on return. |
| Live | Your car is live / המודעה באוויר | View auction and Share use the ordinary public listing. No unsolicited navigation. |

**SC-2** Choose the upload destination from the active prompt, never solely from whether a listing ID exists. Before lookup, camera/file means the existing private plate reader. At the gallery, it means car photos. At mileage it means odometer evidence. At documents it means private evidence. Elsewhere show a compact purpose picker. No document, licence or dashboard photo ever leaks into the gallery. Retain current supported document formats and ownership checks. For a dashboard suggestion use an existing supported reading if available. Without one, store the photo and ask for manual confirmation, never invent mileage or add a paid OCR pass.

**SC-3** Use the native phone camera/files fallback, desktop file picker, multiple selection, orientation and HEIC handling in Demo K. Handle permission denied, large files, an interrupted upload and one bad item among eight. Convert gallery copies only. Preserve originals for evidence and the approved capture-date checks. Show specific reasons at the affected file. A failed item never erases successful work. A retry of a saved file never creates duplicates. Keep owner-only badges, document actions, rechecks and mileage corrections in the seller context.

**SC-4** Autosave through F and G. Permit Later and Save draft even without required items. At review, complete through G only once when terms allow, then use the normal listing draft. When a requirement is deferred or still unresolved, replace the publish action with **Finish …** linked to the first blocker and keep Save draft. Optional proof or reserve never blocks by absence alone. A submitted conflicting document still follows the existing hard checks. Never ask for a mandatory title or wait on an optional description. Make edits update the same record. Use verified server feedback, including recoverable stale versions. When leaving during an unacknowledged edit, finish the save or offer Stay / Discard unsaved change. Do not label unsaved work as saved.

**SC-5** A separate explicit **Publish auction** submits exactly once. Confirm current terms, gallery revision and eligibility. Keep the seller in chat through checking, failed check, correction, retry and success. Reconcile timeouts before resubmitting. When already live, only allow existing permitted changes. No duplicate listing, notification, timer or check on refresh. Never place a bid or publish via free text.

**SC-6** My listings includes incomplete and converted drafts once each. Continue opens the same stage through an owner-only reference. Existing draft, failed check, checking and live deep links recover the correct chat or management view. Keep access to seller replies, edit, confirmed deletion, evidence management and notification links. Management can launch inline chat actions without forcing a separate upload wizard. Keep a compatible recovery route for existing bookmarks throughout the migration.

**SC-7** Remove Sell a car from the shared desktop navigation and mobile menu at cutover. Keep Auctions, Closed auctions, locale, notifications and account. Normal `/sell` entry opens the common seller conversation. Preserve old URLs and any in-progress form session safely. No redirect loop. Keep the former form available solely for staged recovery until acceptance, then remove redundant prompts and dead links. Inspect links in empty states, account menu and listing details. No visible route to a competing default wizard.

## Acceptance

Apply [baseline G-6/G-7](../../audit/061a-baseline.md) to I1, I5 and I6. In the full seller conversation neither Auctions nor Closed auctions is current. Remove the current underline and `aria-current` from both in the desktop and phone navigation, then restore the appropriate link on return. Keep the active prompt and its duration choices visible above the composer at 1440 × 824 in both locales. At narrow widths and 200% zoom, scroll and keyboard focus must expose every option without the fixed bar intercepting a tap. Test choosing a duration without losing any previous value.

1. **I1** A first-time seller enters a plate, confirms, attaches photos before price, gives remaining fields in one turn, skips optional evidence, reviews and publishes without leaving the chat. No manual title, owner-page detour or duplicate input. Repeat in both locales and test a personal import.
2. **I2** Leave after each step before and after conversion. Refresh, change language, change device, sign out/in, use Back and logo. Resume the correct values, ordered files, deferred steps and outstanding task. No cross-account leakage, double save or second draft.
3. **I3** Try every upload control at each stage. Check purpose, count, original timestamps, cover, denial, replacement and out-of-order results. Verify buyer response and direct URLs omit all unapproved/private material. Require actual J1/J2 approval before enabling the new publication journey.
4. **I4** Edit and reset title, change duration and reserve, correct mileage, recover from storage error, signed session expiry and a 409. Double click Publish, lose response, refresh during checking, fail and retry. One real event per valid transition and direct access to the resulting auction.
5. **I5** Desktop and phone have no Sell tab after activation. All direct URLs remain usable. Existing seller actions and account deletion confirmation continue to work. Old navigation still works while the new path is disabled. Test a mixed-version response.
6. **I6** Run `selling.spec.ts`, `sell-chat.spec.ts`, `chat-bar.spec.ts`, `disclosure.spec.ts` and conversation tests. At 320 px with keyboard, no occluded control. In the prepared-file rehearsal target ≤3 minutes active work without coaching. Exclude provider waits and report them separately.

## Bounds and ownership

Feedback ≤200 ms, no additional AI calls for questions determined by state, five-document verification target p95 ≤90 s. Preserve bilingual copy and existing eligibility. Builder owns localized polish and composition, no new visual system. No live feature activation or production data migration as part of test work.
