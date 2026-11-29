# Spec 001: foundation and listing core

## 1. Goal

Stand up the repository and listing-service so that a user can sign up, create a car listing, submit it for checking, and browse listings, with CI running on every PR. Everything later builds on this.

Implements `docs/spec.md` sections 4 to 6 for listing-service, and the conventions in `docs/specs/README.md`. Read that file first.

```mermaid
stateDiagram-v2
    [*] --> draft: POST /listings
    draft --> checking: submit
    checking --> live: internal transition (checks passed)
    checking --> check_failed: internal transition (a check failed)
    check_failed --> checking: submit again
    live --> closed: internal transition (spec 002)
    closed --> [*]
```

## 2. Functional requirements

IDs are from `docs/requirements.md`. The lettered items add the detail this spec fixes.

**Foundation**

- **F-1** Repo layout, shared package and conventions exactly as in `docs/specs/README.md`.
- **F-2** `libs/common` provides: problem+json error types and handlers, request-id middleware, JSON logging, settings from environment variables, and a session verifier other services can import.
- **F-3** `docker-compose.yml` starts Postgres 16 with pgvector for local work. One documented command runs the service; one runs the tests.
- **F-4** `.env.example` lists every variable the service reads. No real values.

**Users and sessions (U-1 to U-7)**

- **U-7.a** Sign-up takes `email`, `display_name`, `password`. Email is trimmed and lowercased, and unique. Display name is 2 to 40 characters. Password is at least 8 characters.
- **U-7.b** Passwords are stored as argon2id hashes. The hash never appears in any response or log.
- **U-7.c** Sign-up and sign-in set an `HttpOnly`, `SameSite=Lax` cookie `tb_session` holding a signed token with the user id and an expiry 7 days ahead. `Secure` is set when the service runs behind HTTPS (a setting).
- **U-7.d** A wrong email and a wrong password return the same `401 invalid_credentials`.
- **U-6.a** No response other than `GET /users/me` contains an email.

**Listings (L-1, L-2, L-4 to L-10, L-13)**

- **L-1.a** Fields and limits:

  | Field | Rule |
  |---|---|
  | `vin` | L-2; stored uppercase |
  | `make`, `model` | 1 to 40 characters |
  | `year` | 1981 to next calendar year |
  | `mileage` | 0 to 999,999, miles |
  | `title` | 5 to 120 characters |
  | `description` | up to 5,000 characters |
  | `starting_price` | integer, at least 1 |
  | `reserve_price` | optional integer, at least `starting_price` |
  | `duration` | one of `10m`, `1h`, `24h`, `7d` |

- **L-2.a** VIN check: exactly 17 characters; letters and digits only, excluding I, O and Q; the 9th character matches the standard check-digit calculation. Lowercase input is accepted and uppercased.
- **L-13** A VIN that already has a listing in `checking` or `live` cannot be submitted again: `409 vin_already_listed`. Drafts do not block.
- **L-5.a** Only the transitions in the diagram are allowed. Each one inserts a row in `listing_status_events` with the old status, the new status, a reason and a time.
- **L-6.a** Submit is allowed from `draft` and `check_failed`, by the seller only. In one transaction it sets `checking`, records the status event, and inserts a `listing.created` row in `outbox` (ADR 001).
- **L-4.a** `ends_at` is null until the listing goes `live`; the internal transition to `live` sets it to now plus the duration.
- **L-8.a** `PATCH` is allowed only in `draft` and `check_failed`, by the seller only.
- **L-9.a** The public list returns `live` listings by default, ordered by `ends_at` ascending; `status=closed` returns closed ones, most recently closed first. Paginated.
- **L-10.a** Optional filters: `make`, `model` (case-insensitive exact), `year_min`, `year_max`, `max_price` (against the starting price in this spec; the current price replaces it in 002).
- **L-V** Visibility: `live` and `closed` listings are public. `draft`, `checking` and `check_failed` are visible to their seller only; anyone else gets `404 listing_not_found`.
- **L-R** `reserve_price` appears only in responses to the seller. Everyone else sees `has_reserve: true|false` and nothing more.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-1 | Every error is problem+json with a `code` from section 4. No stack traces in responses |
| NF-24 | Ownership is checked in the service for `PATCH`, submit and seller-only reads |
| NF-28 | Bodies are validated by schema; unknown fields are rejected; request bodies over 64 KB are refused |
| NF-30 | JSON logs with `request_id`; password and cookie values never logged |
| NF-31 | `GET /healthz` |
| NF-32 | Alembic migrations create the `listing` schema and tables from an empty database |
| NF-33 | GitHub Actions on every PR: ruff, then pytest for `libs/common` and `services/listing` against a Postgres service container. A failing step fails the PR check |
| NF-35 | `contracts/openapi/listing.json` is generated from the app and committed; a test fails if the committed file and the app differ |
| NF-22 | The session signing key comes from the `SESSION_SECRET` variable. The service refuses to start without it |

## 4. Interfaces

### Public, under `/api/v1`

| Method and path | Auth | Success | Error codes |
|---|---|---|---|
| `POST /users` | none | `201` user, sets cookie | `422 validation_error`, `409 email_taken` |
| `POST /sessions` | none | `200` user, sets cookie | `401 invalid_credentials` |
| `DELETE /sessions/current` | session | `204`, clears cookie | `401 not_authenticated` |
| `GET /users/me` | session | `200` user with email | `401 not_authenticated` |
| `GET /users/me/listings` | session | `200` my listings, all statuses | `401 not_authenticated` |
| `POST /listings` | session | `201` listing in `draft` | `401`, `422 validation_error`, `422 invalid_vin`, `422 reserve_below_start` |
| `PATCH /listings/{id}` | session, seller | `200` listing | `401`, `403 not_owner`, `404 listing_not_found`, `409 listing_not_editable`, the `422` codes above |
| `POST /listings/{id}/submit` | session, seller | `202` listing in `checking` | `401`, `403 not_owner`, `404 listing_not_found`, `409 invalid_transition`, `409 vin_already_listed` |
| `GET /listings` | none | `200` page of listings | `422 validation_error` |
| `GET /listings/{id}` | none, or seller | `200` listing | `404 listing_not_found` |
| `GET /healthz` | none | `200` | `503 unhealthy` |

Listing as returned to the public: `id`, `seller` (`id`, `display_name`), `vin`, `make`, `model`, `year`, `mileage`, `title`, `description`, `starting_price`, `has_reserve`, `duration`, `status`, `ends_at`, `created_at`. The seller also gets `reserve_price` and, for `check_failed`, `status_reason`.

### Internal, under `/internal/v1`

| Method and path | Caller | Body | Success | Error codes |
|---|---|---|---|---|
| `POST /listings/{id}/transitions` | worker | `{to, reason}` with `to` one of `live`, `check_failed`, `closed`, and `reason` an object `{code, message, details}` | `200` listing | `404 listing_not_found`, `409 invalid_transition` |

Repeating a transition to the status the listing is already in returns `200` and changes nothing, so a redelivered message is harmless.

### Tables, schema `listing`

| Table | Columns |
|---|---|
| `users` | `id`, `email` (unique), `display_name`, `password_hash`, `created_at` |
| `listings` | `id`, `seller_id` → users, `vin`, `make`, `model`, `year`, `mileage`, `title`, `description`, `starting_price`, `reserve_price` (null), `duration`, `status`, `status_reason` (JSON, null), `ends_at` (null), `created_at`, `updated_at` |
| `listing_status_events` | `id`, `listing_id`, `from_status` (null), `to_status`, `reason`, `created_at` |
| `outbox` | `id`, `event_type`, `payload` (JSON), `created_at`, `sent_at` (null) |

L-13 is enforced by the database, not only by a query before insert: two simultaneous submits of the same VIN must not both succeed.

### Event

`listing.created`, payload: `{event_id, listing_id, vin, make, model, year, request_id, occurred_at}`.

## 5. Acceptance criteria

Each one becomes at least one automated test.

1. **AC-1** Sign-up with valid input returns `201`, sets `tb_session`, and `GET /users/me` then returns that user.
2. **AC-2** Sign-up with an email that exists, in any letter case, returns `409 email_taken`.
3. **AC-3** The stored password value is an argon2id hash and differs from the input. No response body contains `password` or `password_hash`.
4. **AC-4** Sign-in with a wrong password and sign-in with an unknown email both return `401 invalid_credentials` with identical bodies apart from `request_id`.
5. **AC-5** A request with an expired or tampered cookie to a session route returns `401 not_authenticated`.
6. **AC-6** `POST /listings` without a session returns `401`. With one, it returns `201` and status `draft`.
7. **AC-7** VIN table test: a known-valid VIN passes; 16 characters, a VIN containing `I`, `O` or `Q`, and a VIN with a wrong check digit each return `422 invalid_vin`; a lowercase valid VIN is stored uppercase.
8. **AC-8** `reserve_price` below `starting_price` returns `422 reserve_below_start`.
9. **AC-9** A user who is not the seller gets `403 not_owner` on `PATCH` and on submit.
10. **AC-10** Submit on a draft returns `202`; afterwards the listing is `checking`, one `listing_status_events` row and one unsent `outbox` row of type `listing.created` exist for it.
11. **AC-11** If the outbox insert fails, the status is still `draft` (the transaction rolled back).
12. **AC-12** Submit on a listing in `checking`, `live` or `closed` returns `409 invalid_transition`.
13. **AC-13** With one listing of a VIN in `checking`, submitting a second draft with the same VIN returns `409 vin_already_listed`. Two simultaneous submits of two drafts with the same VIN end with exactly one in `checking`.
14. **AC-14** `PATCH` on a `live` listing returns `409 listing_not_editable`.
15. **AC-15** Internal transition `checking` → `live` sets `ends_at` to now plus the duration, within a few seconds. `draft` → `live` returns `409 invalid_transition`. Repeating `checking` → `live` on a live listing returns `200` and does not move `ends_at`.
16. **AC-16** Internal transition to `check_failed` stores the reason object; the seller sees it as `status_reason` (`code`, `message`, `details`); the seller can submit again and reaches `checking`.
17. **AC-17** `GET /listings` returns only `live` listings, soonest `ends_at` first. A draft never appears.
18. **AC-18** `GET /listings/{id}` on someone else's draft returns `404 listing_not_found`; the seller gets `200`.
19. **AC-19** A public listing response contains `has_reserve` and no `reserve_price`; the seller's response contains `reserve_price`. No listing response contains an email.
20. **AC-20** Every error response has content type `application/problem+json`, a `code` from section 4 and a `request_id` that matches the `X-Request-Id` response header.
21. **AC-21** A request sent with `X-Request-Id: abc` produces log lines and a response header carrying `abc`.
22. **AC-22** Migrations run from an empty database to head, and the tests run against the result.
23. **AC-23** The contract test fails when a route is changed without regenerating `contracts/openapi/listing.json`.
24. **AC-24** The CI workflow runs on a pull request and reports lint and test results as checks.
25. **AC-25** Filters: `make` and `model` match regardless of case; `year_min`, `year_max` and `max_price` bound the results.

## 6. Out of scope

Bids, the current price and auction close (002). File upload and the relay that sends `outbox` rows to SQS (003). VIN decoding against NHTSA and the checks (005). Subscribing the email to SNS at sign-up (008). The web UI (009). Deployment (010). Photos, withdrawing a listing, password reset, email verification.

The `/internal/v1` routes carry no authentication in this spec; 010 keeps them unreachable from outside.

## 7. Left to the Builder

Package and dependency tooling, the internal module structure of the service, the token library and format, cursor or offset pagination and the page size, test fixtures and factories, the exact OpenAPI generation command.

If a rule here conflicts with something that turns out to be impractical, stop and ask, as `CLAUDE.md` describes.
