# 056B · One account and a reliable return from Google

Read [the brief](README.md) and [delta](requirements.md). Implements AUTH-1–3, U-2–7, W-5, I-2, N-6/8, B-14, NF-22/24/26/27. Course §§3–7, 9.

## Goal and baseline

A new or returning participant chooses Continue with Google and resumes the exact action. Today `services/listing/src/listing/users.py`, `auth.py`, `web/src/components/auth` and `session` handle email, password and signed cookies. Preserve them and the session-return fix from PR #283. No buyer/seller role selection, marketing step or mandatory preference question.

## Change and interfaces

- Offer one localized Google action on sign-up, sign-in and protected-action prompts. Keep email/password visible and the notification subscription notice concise. No account prompt on ordinary entry. Use a provider-supported Google Identity Services flow for the production HTTPS origin. Support the system browser when an embedded scanner blocks sign-in. Cancellation leaves a usable page.
- Proposed listing API `POST /api/v1/sessions/google` receives the provider credential, a single-use challenge bound to the initiating browser and locale. Use a server-issued nonce, origin and CSRF checks, the provider's token validation guidance for signature, issuer, audience, lifetime and verified email, and stable subject as identity. Return the same session and user response as ordinary sign-in. See [Google's server verification guide](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) and [OpenID Connect guide](https://developers.google.com/identity/openid-connect/openid-connect). Do not log credentials, codes, cookies or raw callback bodies. Use the existing secret/config path.
- Store a unique provider/subject mapping to the existing user ID. One transaction for first registration and identity. Allow a provider-only account without a usable local password. Never substitute a known password. Normalize display names under existing rules, with an editable fallback only if required. Subscribe once for a new user. Never expose email as the public name.
- An email collision with a password account requires authenticating that account before explicitly linking. Never silently merge on matching email. Handle concurrent callbacks with uniqueness and idempotency. Preserve account language and ownership, seller access, bids and notifications. Log out through the existing route.
- Define a one-use return intent with an allowlisted local destination, action, listing ID or plate, language, amount or unsent text as applicable. Keep sensitive fields in volatile tab state for popup login. For full-page return use a browser-bound opaque one-time handle with a 10 min server expiry and no body in URLs, telemetry or persistent browser storage. Clear after consumption, expiry, sign-out or account change. Resume only the single explicit intent from the initiating guest. No private conversation transfer.
- Sell returns to a revalidated car. Bid returns to the same car with latest eligibility and minimum, preserving the amount for explicit review. Never auto-submit, auto-raise, publish or send a message on login. If the listing closed or became unavailable show its status. Keep safe drafts on cancel. Typed failures include `google_sign_in_failed`, `account_link_required` and `provider_unavailable` with no secrets. Email login remains functional if Google is disabled.

## Acceptance tests

Use the [ADR 015 session check](../../adr/015-demo-contracts.md) from A on initial page load, including the mock API and browser tests. Replace the existing anonymous `getMe()` call in SessionProvider. Preserve the in-flight sign-in and sign-out precedence. Verify one bootstrap per page load, shared guest identity across tabs, no guest 401 in the console, no exposure of the cookie to JavaScript and no new request for each client-side navigation. Do not report a service outage as a successful guest session.

Apply [F7, F8 and F12](../../audit/demo-l-controls.md). Test both language mismatches with both providers. A valid protected return restores the initiating page language under AUTH-2. A plain sign-in still uses the stored account language under [I-2.a](../010-web-ui.md). Neither return silently changes that preference. Preserve safe query state and selected work without putting private text or identifiers in a URL. Check a fresh guest, expired session and a service outage separately. Record the exact request causing console noise. Preserve the protected route’s 401 contract and surface genuine outages.

1. **B1** New Google user then returning user, two simultaneous first callbacks and repeated refresh produce one user, one subscription, correct locale and a working sign-out. A Google-only user cannot log in with a blank password. Existing email login passes.
2. **B2** Wrong issuer, audience, signature, nonce, expiry, replay, missing verified email and cross-browser return fail without creating a session. External return targets are rejected. Prove a matching email alone cannot take ownership.
3. **B3** Start from plate, bid and seller-contact paths supported by D. Test both languages, both auth methods, cancellation, blocked provider, Back, reload, slow session and expired intent. Exactly one resumed action, zero unsolicited writes. Bid changed during sign-in requires fresh confirmation.
4. **B4** On real iOS Safari and Android Chrome open the QR destination from the camera with a first-time account outside the development team. Verify usable email fallback and successful Google return on the actual origin. Record provider configuration readiness separately from mocked CI.

## Bounds and ownership

p95 ≤1 s internal processing excluding provider and human time, visible recovery after 10 s of backend wait. Zero model calls. Builder chooses supported library and callback plumbing within approved dependencies. Provider setup, account credentials, paid resources and account recovery are outside the PR. Report any missing client registration as an external dependency.
