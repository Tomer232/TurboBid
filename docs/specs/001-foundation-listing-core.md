# Spec 001: foundation and listing core

## 1. Goal

Stand up the repository and listing-service so that a user can sign up, type a licence plate, get the car from the registry tables, create a listing for it, submit it for checking, and browse listings, with CI running on every PR. Everything later builds on this.

Realigned on 2 Dec 2026 to requirements version 3 (Israel, plates, NIS, two languages).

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

- **U-7.a** Sign-up takes `email`, `display_name`, `password` and an optional `locale` (`he` or `en`, default `he`; I-2). Nothing else: no email verification, no password reset, no profile page. Email is trimmed and lowercased, and unique. Display name is 2 to 40 characters. Password is at least 8 characters.
- **U-7.b** Passwords are stored as argon2id hashes. The hash never appears in any response or log.
- **U-7.c** Sign-up and sign-in set an `HttpOnly`, `SameSite=Lax` cookie `tb_session` holding a signed token with the user id and an expiry 7 days ahead. `Secure` is set when the service runs behind HTTPS (a setting).
- **U-7.d** A wrong email and a wrong password return the same `401 invalid_credentials`.
- **U-6.a** No response other than `GET /users/me` contains an email.
- **I-2.a** `PATCH /users/me` changes `locale` and nothing else. The service itself returns codes and values, never translated sentences (I-6).

**Plate lookup (G-8, first slice)**

- **G-8.a** listing-service owns a second schema, `registry`. This spec creates one table in it, `registry.vehicles`, with the columns in section 4, and a lookup function `lookup_plate(plate)` that every caller uses. Nothing in this spec loads the table: tests insert rows, and spec 014 adds the nightly load, the other datasets and the remaining outcomes.
- **G-8.b** In this spec the lookup has two outcomes: `ok` with the car, or `plate_not_found`. The outcome type is an enum that already lists all six codes of G-8, so 014 adds behaviour without changing the contract.
- **G-9.a** `GET /registry/plates/{plate}` returns the outcome and, for `ok`, the car card fields this spec has: make, model, trim, year, colour, fuel, VIN, first registration month, current owner type, last test date, test validity date. Values are returned as stored (Hebrew) together with their enum codes where section 4 defines one (I-7).

**Listings (L-1 to L-10, L-13)**

- **L-1.a** The seller sends the fields below. Make, model, year and the rest of the car are not accepted from the client: at creation the service looks the plate up and stores the result on the listing as `car` (a snapshot, with the registry data date).

  | Field | Rule |
  |---|---|
  | `plate` | L-2; stored as digits only |
  | `mileage` | 0 to 999,999, kilometres |
  | `title` | 5 to 120 characters, Hebrew or English |
  | `description` | up to 5,000 characters |
  | `starting_price` | integer NIS, at least 1 |
  | `reserve_price` | optional integer NIS, at least `starting_price` |
  | `duration` | one of `10m`, `1h`, `24h`, `7d` |

- **L-2.a** Plate check: after removing dashes and spaces, exactly 7 or 8 digits. Anything else is `422 invalid_plate`, before any lookup.
- **L-3.a** A draft is created only when the lookup outcome is `ok` (and, from 014, `ok_personal_import`). Any other outcome returns `422` with that outcome as the `code`.
- **L-13** A plate that already has a listing in `checking` or `live` cannot be submitted again: `409 plate_already_listed`. Drafts do not block.
- **L-5.a** Only the transitions in the diagram are allowed. Each one inserts a row in `listing_status_events` with the old status, the new status, a reason and a time.
- **L-6.a** Submit is allowed from `draft` and `check_failed`, by the seller only. In one transaction it sets `checking`, records the status event, and inserts a `listing.created` row in `outbox` (ADR 001).
- **L-4.a** `ends_at` is null until the listing goes `live`; the internal transition to `live` sets it to now plus the duration.
- **L-8.a** `PATCH` is allowed only in `draft` and `check_failed`, by the seller only. `plate` cannot be patched; a different car is a new listing.
- **L-9.a** The public list returns `live` listings by default, ordered by `rank_key` descending, then `ends_at` ascending. `sort=ending` orders by `ends_at` only. `status=closed` returns closed ones, most recently closed first. Paginated. `rank_key` is an integer column that defaults to 0 here; spec 006 writes it.
- **L-10.a** Optional filters: `make` (matches the Hebrew or the English name, case-insensitive), `model`, `year_min`, `year_max`, `max_price` (against the starting price in this spec; the current price replaces it in 002).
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
| `PATCH /users/me` | session | `200` user | `401 not_authenticated`, `422 validation_error` |
| `GET /registry/plates/{plate}` | none | `200` outcome and car card | `422 invalid_plate` |
| `POST /sessions` | none | `200` user, sets cookie | `401 invalid_credentials` |
| `DELETE /sessions/current` | session | `204`, clears cookie | `401 not_authenticated` |
| `GET /users/me` | session | `200` user with email | `401 not_authenticated` |
| `GET /users/me/listings` | session | `200` my listings, all statuses | `401 not_authenticated` |
| `POST /listings` | session | `201` listing in `draft` | `401`, `422 validation_error`, `422 invalid_plate`, `422 plate_not_found` (and the other G-8 outcome codes), `422 reserve_below_start` |
| `PATCH /listings/{id}` | session, seller | `200` listing | `401`, `403 not_owner`, `404 listing_not_found`, `409 listing_not_editable`, the `422` codes above |
| `POST /listings/{id}/submit` | session, seller | `202` listing in `checking` | `401`, `403 not_owner`, `404 listing_not_found`, `409 invalid_transition`, `409 plate_already_listed` |
| `GET /listings` | none | `200` page of listings | `422 validation_error` |
| `GET /listings/{id}` | none, or seller | `200` listing | `404 listing_not_found` |
| `GET /healthz` (at the root, not under `/api/v1`) | none | `200` | `503 unhealthy` |

Listing as returned to the public: `id`, `seller` (`id`, `display_name`), `plate`, `car` (the registry snapshot and its data date), `mileage`, `title`, `description`, `starting_price`, `has_reserve`, `duration`, `status`, `ends_at`, `created_at`. The seller also gets `reserve_price` and, for `check_failed`, `status_reason`.

### Internal, under `/internal/v1`

| Method and path | Caller | Body | Success | Error codes |
|---|---|---|---|---|
| `POST /listings/{id}/transitions` | worker | `{to, reason}` with `to` one of `live`, `check_failed`, `closed`, and `reason` an object `{code, message, details}` | `200` listing | `404 listing_not_found`, `409 invalid_transition` |

Repeating a transition to the status the listing is already in returns `200` and changes nothing, so a redelivered message is harmless.

### Tables, schema `listing`

| Table | Columns |
|---|---|
| `users` | `id`, `email` (unique), `display_name`, `password_hash`, `locale`, `created_at` |
| `listings` | `id`, `seller_id` → users, `plate`, `car` (JSON snapshot), `car_make`, `car_model`, `car_year` (copied out of the snapshot for filtering), `mileage`, `rank_key` (integer, default 0), `title`, `description`, `starting_price`, `reserve_price` (null), `duration`, `status`, `status_reason` (JSON, null), `ends_at` (null), `created_at`, `updated_at` |
| `listing_status_events` | `id`, `listing_id`, `from_status` (null), `to_status`, `reason`, `created_at` |
| `outbox` | `id`, `event_type`, `payload` (JSON), `created_at`, `sent_at` (null) |

L-13 is enforced by the database, not only by a query before insert: two simultaneous submits of the same plate must not both succeed.

### Table, schema `registry`

| Table | Columns |
|---|---|
| `vehicles` | `plate` (primary key, digits), `make_code`, `make_he`, `model_code`, `model_he`, `model_type`, `commercial_name` (the English name), `trim`, `year`, `colour_he`, `fuel_he`, `fuel` (enum), `owner_type_he`, `owner_type` (enum: private, leasing, company, dealer, rental), `vin`, `last_test_date`, `test_valid_until`, `first_registration` (year and month), `data_date` |

Source field names for these columns, and the enum mappings for `fuel` and `owner_type`, are in `docs/data/israel-vehicle-data.md`.

### Event

`listing.created`, payload: `{event_id, listing_id, plate, request_id, occurred_at}`.

## 5. Acceptance criteria

Each one becomes at least one automated test.

1. **AC-1** Sign-up with valid input returns `201`, sets `tb_session`, and `GET /users/me` then returns that user.
2. **AC-2** Sign-up with an email that exists, in any letter case, returns `409 email_taken`.
3. **AC-3** The stored password value is an argon2id hash and differs from the input. No response body contains `password` or `password_hash`.
4. **AC-4** Sign-in with a wrong password and sign-in with an unknown email both return `401 invalid_credentials` with identical bodies apart from `request_id`.
5. **AC-5** A request with an expired or tampered cookie to a session route returns `401 not_authenticated`.
6. **AC-6** `POST /listings` without a session returns `401`. With one and a plate present in `registry.vehicles`, it returns `201`, status `draft`, and a `car` snapshot equal to the registry row. A body that tries to set `make`, `model` or `year` is rejected as an unknown field.
7. **AC-7** Plate table test: 7 digits and 8 digits pass; `12-345-67` and `123 45 678` are accepted and stored as digits; 6 digits, 9 digits and a plate with a letter each return `422 invalid_plate`. A valid plate that is not in `registry.vehicles` returns `422 plate_not_found` on create, and outcome `plate_not_found` on `GET /registry/plates/{plate}`.
8. **AC-8** `reserve_price` below `starting_price` returns `422 reserve_below_start`.
9. **AC-9** A user who is not the seller gets `403 not_owner` on `PATCH` and on submit.
10. **AC-10** Submit on a draft returns `202`; afterwards the listing is `checking`, one `listing_status_events` row for the submit (besides the row written at creation) and one unsent `outbox` row of type `listing.created` exist for it.
11. **AC-11** If the outbox insert fails, the status is still `draft` (the transaction rolled back).
12. **AC-12** Submit on a listing in `checking`, `live` or `closed` returns `409 invalid_transition`.
13. **AC-13** With one listing of a plate in `checking`, submitting a second draft with the same plate returns `409 plate_already_listed`. Two simultaneous submits of two drafts with the same plate end with exactly one in `checking`.
14. **AC-14** `PATCH` on a `live` listing returns `409 listing_not_editable`.
15. **AC-15** Internal transition `checking` → `live` sets `ends_at` to now plus the duration, within a few seconds. `draft` → `live` returns `409 invalid_transition`. Repeating `checking` → `live` on a live listing returns `200` and does not move `ends_at`.
16. **AC-16** Internal transition to `check_failed` stores the reason object; the seller sees it as `status_reason` (`code`, `message`, `details`); the seller can submit again and reaches `checking`.
17. **AC-17** `GET /listings` returns only `live` listings, highest `rank_key` first, then soonest `ends_at`; `sort=ending` orders by `ends_at` alone. A draft never appears.
18. **AC-18** `GET /listings/{id}` on someone else's draft returns `404 listing_not_found`; the seller gets `200`.
19. **AC-19** A public listing response contains `has_reserve` and no `reserve_price`; the seller's response contains `reserve_price`. No listing response contains an email.
20. **AC-20** Every error response has content type `application/problem+json`, a `code` from section 4 and a `request_id` that matches the `X-Request-Id` response header.
21. **AC-21** A request sent with `X-Request-Id: abc` produces log lines and a response header carrying `abc`.
22. **AC-22** Migrations run from an empty database to head, and the tests run against the result.
23. **AC-23** The contract test fails when a route is changed without regenerating `contracts/openapi/listing.json`.
24. **AC-24** The CI workflow runs on a pull request and reports lint and test results as checks.
25. **AC-25** Filters: `make` matches the Hebrew name and the English name regardless of case; `year_min`, `year_max` and `max_price` bound the results.
26. **AC-26** Sign-up without `locale` stores `he`; `PATCH /users/me` with `locale: en` changes it; any other value is `422`. No response body in this service contains a translated sentence: errors carry a `code`, and `detail` is English for developers only.
27. **AC-27** A title and description in Hebrew are stored and returned unchanged, character for character.

## 6. Out of scope

Bids, the current price and auction close (002). Photos, documents, the "at least one photo to submit" rule (L-11) and the relay that sends `outbox` rows to SQS (003). Loading the registry, the other registry datasets, the remaining lookup outcomes and the full car card (014). Checks, badges and the trust rank (006). Subscribing the email to SNS at sign-up (009). The web UI and its translations (010). Deployment (011). Withdrawing a listing, password reset, email verification.

The `/internal/v1` routes carry no authentication in this spec; 011 keeps them unreachable from outside.

## 7. Left to the Builder

Package and dependency tooling, the internal module structure of the service, the token library and format, cursor or offset pagination and the page size, test fixtures and factories, the exact OpenAPI generation command.

If a rule here conflicts with something that turns out to be impractical, stop and ask, as `CLAUDE.md` describes.
