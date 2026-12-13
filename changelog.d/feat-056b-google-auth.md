### Added

- Continue with Google beside email on the sign-in and sign-up pages and in the ask and sell sign-in prompts, in Hebrew and English. A new Google user is created in the page's language. A Google address that already has a password account is linked only after signing in with the password, never merged by email (056 Demo B, AUTH-1).
- Google sign-in checks: a single-use challenge bound to the browser and language, verified Google ID tokens (signature, issuer, audience, expiry, nonce, verified email), key rotation, and a safe 503 when Google's keys are unreachable. Setting `GOOGLE_CLIENT_ID` empty turns Google off and hides the button.
- Return to a protected action after signing in: a bid, a question, or a sell message waits on the server for ten minutes, private to the browser and tab that started it. It comes back once, only for review, in the language it started in. Back, sign-out or expiry drop it (AUTH-2, AUTH-3).
- Migration 0036: `user_identities`, `sign_in_challenges` and `return_intents`; `users.password_hash` may be empty for Google-only accounts.

### Changed

- The header's Sign in link keeps the page's query in `next` (Demo L F7). A plain sign-in still lands in the account's language (F8).
- The web app reads the session from `GET /sessions/current` once per page load. An outage is no longer shown as signed out, and the Sign in link stays reachable (ADR 015, F12).
