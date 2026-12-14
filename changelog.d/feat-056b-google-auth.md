### Added

- Continue with Google beside email on the sign-in and sign-up pages and in the ask and sell sign-in prompts, in Hebrew and English. A new Google user is created in the page's language. A Google address that already has a password account is linked only after signing in with the password, never merged by email; a sign-up that takes the address while a first Google sign-in is under way leaves that sign-in with `account_link_required` and nothing stored. Google addresses follow the sign-up address rules, and a name that looks like an address or holds unprintable characters is never used as the display name (056 Demo B, AUTH-1).
- Google sign-in checks: a single-use challenge bound to the browser and language, verified Google ID tokens (signature, issuer, audience, expiry, nonce, verified email), key rotation, and a safe 503 when Google's keys are unreachable. Setting `GOOGLE_CLIENT_ID` empty turns Google off and hides the button.
- Return to a protected action after signing in: a bid, a question, or a sell message waits on the server for ten minutes, private to the browser and tab that started it. It comes back once, only for review, in the language it started in, and only to the first account that signs in or registers in that browser: a different account signing in first, with or without signing out, drops it for good, as do Back, sign-out and expiry. A browser keeps one waiting action, even when two tabs save at once (AUTH-2, AUTH-3).
- Migration 0036: `user_identities`, `sign_in_challenges` and `return_intents` (one per browser, with the owning account once someone signs in); `users.password_hash` may be empty for Google-only accounts.
- The session check, `GET /sessions/current`, sends `X-Google-Sign-In: enabled` or `disabled` with an unchanged body, so the page can leave Google out without a failing request.

### Changed

- The header's Sign in link keeps the page's query in `next` (Demo L F7). A plain sign-in still lands in the account's language (F8).
- The web app reads the session from `GET /sessions/current` once per page load. An outage is no longer shown as signed out, and the Sign in link stays reachable (ADR 015, F12).
- The cleanup task that deletes expired guest quota rows now also deletes expired sign-in challenges and return intents, at startup and every ten minutes, instead of waiting for the next visitor to save an action.
