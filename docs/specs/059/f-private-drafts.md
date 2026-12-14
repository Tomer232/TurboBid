# 059F · Save an incomplete seller draft safely

Read the [queue and shared delivery rules](../059-home-and-selling.md) and [ADR 013](../../adr/013-chat-first-selling.md) before starting. They are part of this assignment.

## Goal and starting point

Request 9, persistence. Course §§3–7, 9. L-1–8/13/16–20, Q-16–20, U-2/4, W-4/11/12, NF-1/5/22/24/26/28/30/32/35. Depends on E. Inspect `services/listing/src/listing/{models,schemas,seller_rules,listings,sell_chat,registry_routes}.py`, migrations, owner dashboard and deletion tests. See 024, 044 and 055. Today's `SellDraft` lives in the browser until all auction inputs exist. The database requires price, mileage and duration.

## Persisted state

- **PD-1** Add a private, authenticated intake table in listing-service, separate from auction statuses. A stable UUID belongs to one account and one normalized plate. Store only validated known values, a monotonic revision, timestamps, deferred-step flags, optional text overrides and the resume step. Unknowns stay absent. No raw conversation, credentials, public index, bid, rank, MCP result, evidence history, worker evaluation, seller notification or auction timer before submission.
- **PD-2** Only explicit **Sell this car** creates or resumes intake after sign-in. Lock the seller as in `seller_rules.py`, resolve an existing open listing before creating anything and return its correct destination. One active intake per owner and plate. Update old create paths to reject competing creation while intake exists, with a recoverable owner-only resume reference. Two different sellers' early drafts do not reserve a public plate. Recheck listability, other seller and L-18/19 on start, transfer and actual submission. Existing open drafts remain resumable when the user reaches the limit. Current three-car limit counts checking/live only.
- **PD-3** Autosave acknowledged changes after each submitted answer, selection or Later. One accepted revision per logical edit. Authorize every read, write and removal by current session. Validate price and mileage using existing rules immediately when possible. A reserve without price remains pending cross-validation. Never silently alter a conflicting value. Return field-specific errors, preserve unchanged valid values. Keep custom-end semantics and server time. No incomplete state can be submitted through a legacy endpoint.
- **PD-4** Resume from the owner dashboard, the same plate, a signed-in deep link or a fresh device. Derive next missing step from server state and deferrals. Do not return a deleted record after sign-in. Keep intake until explicit deletion or conversion. Cancellation of the current chat only leaves the flow. Confirm deletion and use G's file cleanup after attachments land.

## Owner-only interface

All paths under `/api/v1` via the usual proxy. Add typed OpenAPI responses and client fixtures. No plate in a browser resume URL. No public owner metadata.

| Method and path | Request and result |
|---|---|
| `POST /sell/drafts` | Normalized plate and unique operation ID. Return 201 for new intake, 200 for existing intake or an existing listing reference. Never create on a lookup GET. |
| `GET /sell/drafts` | Current account's incomplete drafts only. Paginated, newest change first. Summary includes ID, safe car name, revision, saved time and next action. |
| `GET /sell/drafts/{id}` | Return private draft snapshot with safe car card, fields, deferred steps, missing requirements, revision and state. A converted ID returns the matching listing reference. |
| `PATCH /sell/drafts/{id}` | Expected revision, operation ID and changed allowlisted fields only. Omitted means unchanged. Explicit clear removes a permitted value. Return the new snapshot. Plate and owner are immutable. |
| `DELETE /sell/drafts/{id}` | Owner and expected revision required. Delete unconverted intake only. Never cascade to an auction. |

Use a discriminated `intake` or `listing` reference shared by F–I. Error policy is 401 guest, 404 absent or foreign, 409 `draft_changed` for stale revision, 409 `draft_converted` on stale writes, 422 for invalid fields, and existing typed plate and limit failures. Deduplicate retries before evaluating a stale revision. Same operation with changed payload returns conflict. Bound replay records to 24 hours and preserve durable uniqueness after expiry. Never return a foreign ID.

## Acceptance

1. **F1** Lookup alone writes zero rows. Sign in and start with just a valid plate. Resume after two devices, reload, logout/login and locale change. Account switch shows nothing of the prior owner. Verify no public listing in any read path.
2. **F2** Two starts in parallel and a simultaneous legacy create yield a single editable destination. Cover existing intake, draft, check_failed, checking, live and closed, inactive registry, personal import, wrong owner and three active cars.
3. **F3** Save values out of order, defer required and optional steps, edit mileage, change price under reserve, invalid duration and hostile unknown fields. Server returns only legitimate values and missing requirements. No placeholder bid amount or fake mileage.
4. **F4** Lost response with replay, stale tab, two competing mutations, repeated deletion and deletion after transfer. One effective change. Newer server state wins and can be recovered without guessing. No mutation for a foreign session.
5. **F5** Upgrade a populated test database and verify existing listings, uniqueness, reads, historic records, submission and deletion. Confirm old web behavior with new intake creation disabled. Rollback keeps private records retrievable via a compatible reader.

### Integration with 059E and 059G

The listing contract and migration 0037 at `56ec905` are the dependency for F. Reuse the title derivation and independent overrides there. F owns migration 0038, listing-service, its OpenAPI snapshot, local disabled-by-default configuration, service tests, contract fixtures and a separate changelog fragment. Leave web consumers and the web mock to their owners. The E editor correction can proceed separately. Verify the combined tree before starting J2.

Keep the same UUID on promotion. Test converted references and stale mutations with a conversion fixture. The attachment transfer and promotion transaction belong to G. While creation is disabled, keep authenticated recovery reads available. Verify rollback by switching off new writes and reading existing records with the compatible reader. Never drop populated private drafts as routine rollback. Test two sessions for one owner and a separate owner at the HTTP boundary. UI and device journeys remain with H, I and J.

### Review corrections on `cc880b2`

1. **F2, F4 · Record every successful start.** Both 200 branches skip the operation ledger. Commit a receipt under the seller lock for a resumed intake and an existing listing just as for a 201. An identical retry returns the original destination ID with its latest authorized state, including conversion. If that destination has been deleted, return 404 `draft_not_found` without creating or selecting a replacement, even if another draft now has the same plate. An existing listing can lack an intake row. Preserve the distinction when replaying it. Same operation with a different normalized plate, target or action returns 409 `operation_conflict`. Do not copy plates or private content into receipts. Test both 200 branches, lost replies, competing requests, conversion, deletion and replacement, the original 201 path and an unrelated account. Keep the current 24-hour replay boundary.
2. **F4 · Expire receipts for idle owners.** Today only a subsequent write by the same owner removes an expired receipt. Add startup and periodic pruning to the existing expired-row cleaner, using the entire owner and operation key. Reuse bounded batches, short transactions, locked-row handling and prompt shutdown. At 24 hours a receipt is immediately unusable and the next sweep must reclaim it without another request. Cover multiple batches, independent owners sharing an operation ID with different expiry times, an idle service, restart and recovery. Keep an unexpired receipt usable. Avoid an unbounded owner delete in the request path. Keep the existing quota and auth cleanup tests.
3. **F3 · Preserve omitted description languages.** The legacy listing input copies the other language during validation. Applying that result to both columns overwrites a previously saved translation on a partial intake edit. On private intake PATCH, update only the submitted languages, preserve the other stored text exactly and keep the existing single-language fallback on first entry. An empty object leaves both unchanged. Explicit whole-field null clears both. Preserve existing listing create and PATCH semantics from 021. Test both directions, replay, revision counts and explicit clear.
4. **F1, F5 · Document actual responses and prove compatibility.** The POST 200 has no JSON schema in OpenAPI. Expose the typed intake/listing union for that response and document the replay 404. Verify generated output and real fixtures. Include `private, no-store` on DELETE 204 and draft error responses with private state, including stale or converted destinations. Check the legacy create conflict with its owner reference. Scope header changes to these routes. On a populated 0037 upgrade, verify historical data still reads correctly and an existing complete draft can be submitted. Verify deletion and the disabled-write path. Never advise deploying a writer that ignores populated intake rows. Rollback uses the compatible reader and write switch.

Limit these changes to listing-service, the listing OpenAPI snapshot and the existing F fragment. Migration 0038 is still unreleased. Prefer the existing columns if they suffice. No gallery work or web changes. Run failed reproductions first and then changed and directly dependent tests.

### Replay precedence after deletion

A start receipt identifies the original destination by owner and immutable ID. Check that destination before comparing the normalized plate. If it was deleted, return 404 `draft_not_found` even if the retry carries a different plate. Never create, disclose or select a replacement. While the destination exists, a different plate gives 409 `operation_conflict`. A different operation type or target remains a conflict. This keeps both plate digits and a guessable plate digest out of the receipt. The 24-hour limit applies to replay eligibility. The periodic cleaner reclaims expired rows on its next pass.

## Bounds and rollout

p95 ≤500 ms for owner reads/writes excluding file transfers, no model call for storing values, no raw plate or file data in telemetry. Additive migration. Keep new writes disabled until G and I are compatible. Builder owns storage layout, transaction granularity and idempotency ledger. No frontend redesign or changes to auction facts.
