# 059J · Prove the complete journey and cutover

Read the [queue and shared delivery rules](../059-home-and-selling.md) and [ADR 013](../../adr/013-chat-first-selling.md) before starting. They are part of this assignment.

## Goal

Independently verify requests 1–9 on one integrated revision. Course §9. All 059 requirements, NF-1–3/6/9–18/24–35. Start after A–I and the public gallery admission checks. Own integrated test coverage, release evidence and any final configuration wiring. Report behavior defects to their owner. Never remove an assertion simply because the implementation fails it.

## Acceptance matrix

| ID | Exercise | Pass condition |
|---|---|---|
| J1 | Filter, refine, show more, open a car, Back, then logo. Complete an old search after the logo click. | Back restores the exploration. Logo restores the default live homepage. No old result, filters or late navigation. History and saved drafts survive. |
| J2 | Load nine ranked fixtures including a tie. Select car seven, Ask at the edge of rotation, wait 30 s, change rank, then ask about its service. | Exactly seven eligible cars in server order. One selected subject, no wrong-car request, no search call. The answer cites that car only. |
| J3 | Click photo, heading, price, km, countdown and whitespace separately. Hover, tap and keyboard-open both badge types on two different level-2 fixtures. Operate arrows, indicators, Ask and browse-all. | Every surface has one correct outcome. Earned groups and actual warnings only. No overlap, accidental navigation or inaccessible control. |
| J4 | Open conversation at zero turns, type, toggle, submit, collapse with a pending reply and reopen. Repeat on phone and after language switch. | One composer, text preserved, no duplicate sends. Correct Chat / Car or Chat / Results state. |
| J5 | Ask a known, partial and unsupported question. Show a documented fact and an attributed seller reply. Test seller, guest and buyer. | No buyer coaching, hidden evidence or false sent message. Seller-only actions remain useful. Test the private-guest variant if Demo D has landed. |
| J6 | Type a plate while logged out. Preview and leave. Repeat, sign in, add photos first, defer mileage and leave. Resume through My listings on another device. | No write before explicit intent. One private draft thereafter, same ID, no public files or fake values. |
| J7 | Complete by natural language, edit amount twice, set custom end, remove reserve, skip all optional documents. Lose a save response. Force text generation failure. | Correct terms and automatic title. No required text. Restore only once. Retry or cancel preserves earlier edits. |
| J8 | Upload a non-car among valid photos, retry a bad image, cancel a camera permission, add odometer and service records. Change account during a delayed response. | File purposes and privacy hold. Only approved gallery bytes visible after publication. No old-account response or accidental file transfer. |
| J9 | Confirm once, double-tap, lose response, refresh during checking, exercise a recoverable block and retry. Open the public auction from chat. | Correct server state after every return. One submission event per attempt, one first publication. One approved card with intended title. No mandatory dashboard detour. |
| J10 | Open old draft URLs and notification links. Test all menu sizes, expired session, outage, new creation disabled and re-enabled. | No dead link or unresumable record. No Sell tab on the enabled journey. Old auctions, bid confirmation, seller edits, deletion and active notifications still work. |

## Execution and evidence

- Use existing mock server and isolated PostgreSQL fixtures for repeatable runs. Also exercise the real local listing HTTP path with mocked external services for J6–J10. A browser stub alone cannot prove persistence, locking, storage permissions or event cardinality. Use a fake clock for timing, expiry and replay. Keep real owner material outside source control.
- Run both languages, widths 320, 390, 1199, 1200 and 1366 px. Include keyboard, reduced motion, touch, 200% zoom, browser restarts, offline transitions and two simultaneous sessions. Test long mixed-direction names, a seven-digit price and a short landscape phone. Verify no untranslated key, duplicate input, clipped action, broken focus or new console error.
- Run the delivery commands in the parent and existing unaffected search, conversation, selling, disclosure, bidding, account and notification suites. Check no extra LLM request from reset, layout toggles, opening a listing, numeric plate entry, defaults, autosave or file transfer. Record counts in normal, retry and failure cases.
- Verify 150–200 ms local interaction targets from the task specs, p95 registry ≤300 ms, save ≤500 ms, answers ≤8 s and five-document checks ≤90 s. Label local timing separately from provider timing. Use [Demo M](../056/M-release-tests.md) for the 30-guest run, physical phone checks and [rehearsal](../056/rehearsal.md). Do not claim production performance from mocked runs.
- Test rollback with existing intake, staged photos, manual title override, ordinary draft, checking and live listing. Disable new entry and preserve a compatible owner reader. Re-enable without duplicate records, lost files or public exposure. Never downgrade to a reader that could expose pending objects.
- Produce a sanitized report for each acceptance ID with observed result, test name, command, revision, language, owner and evidence. Gate cutover on the full local matrix and the actual installed admission mechanism. Leave external validation visibly unverified until authorized. Do not deploy or run a paid batch for this task.

## Interfaces, exclusions and decisions

Tests use existing public and owner contracts, fixture controls and read-only assertions against isolated test storage. No new production debug endpoint, model, cloud service, product redesign or scope cut. Builder owns harness structure. A failed gate names the responsible letter, reproduction and expected result. Retest the fix and affected neighbors before handoff.
