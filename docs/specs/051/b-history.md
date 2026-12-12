# 051b · Verified history across owners

## Goal

Implement [051](../051-disclosure-and-vehicle-history.md) AC-7, AC-8 and AC-10, [course spec](../../spec.md) §§3–5, C-7, C-9, C-21, D-12 to D-17, Q-2, Q-7 and NF-37. A resale keeps independently established vehicle events while the new seller starts with no disclosure credit.

## Data and identity

Listing-service owns the migration and reads. Use 051a's validated evidence, never an agent search across listings.

| Private record | Required attributes and invariants |
|---|---|
| Vehicle identity | Opaque ID and a unique keyed digest of the normalized, verified full registry VIN. Keep key material outside the database and repository. Use one stable versioned key per environment. No fallback to plate, make, VIN fragment or seller input |
| Event | Vehicle ID, stable event ID, kind, typed value, date and precision, source category, validation rule version, state and revision. Allow only independently verified mileage, routine service, repair, safety and claims findings |
| Provenance | Internal source reference, source revision, stable fact key, ingestion time. Unique per source revision and fact. Separate from public event data. Deleting a document must not cascade into deletion of established history |
| Correction | Target event and expected revision, replacement or invalidation, reason code, audit time and validation record reference. Keep a supersession chain. Never mutate the original value in place |

Do not store raw identifiers, document text, quotations, personal information, insurer details, amounts, private explanations or seller identity in the event payload. Only the restricted provenance path may resolve source records. A simulation flag must be derived from the trusted environment and listing provenance. Reject simulated or indeterminate origin for retention. Never emit genuine events from the presentation environment.

## Write and read protocol

1. Validate the identity and source while evaluating. A draft or failed check writes no shared event. Commit accepted events on the first successful transition to live or on a successfully accepted live revision. Check the current attempt and source revision in the transaction. A close or change of owner cannot erase prior history.
2. Lock by vehicle identity for concurrent publications. A repeated delivery of the same fact is a no-op. For a duplicate from a second source keep provenance but count a single visit or incident. Group only where identity and evidence establish the link. An unlinked repair cannot clear an earlier claim.
3. Read active events for this identity at a known revision. Deduplicate against current verified facts. Add only the allowed Car reasons to the evaluation. Never carry earlier seller responses, coverage intervals for Seller credit, or another listing's fact IDs into a public response. A missing verified VIN skips reuse and recording. An unavailable history store is a retryable error, distinct from a successful empty lookup.
4. File removal immediately withdraws current listing evidence, citations and retrieval eligibility under D-15. Only a corrected source revision independently validated against the same vehicle and event may supersede or invalidate it. A seller, operator or model cannot invalidate it by assertion. Reject unmatched, ambiguous and stale revisions. On correction, invalidate or supersede only the affected provenance, retain other valid support, advance vehicle revision and enqueue affected live listings through the outbox. A stale job cannot restore a withdrawn value. Suppress obsolete summaries and cached public answers that cite the invalidated history until refreshed.
5. A re-evaluation reads history without republishing inherited events. Emit no new work for an unchanged revision. History-only changes cannot trigger a cycle across listings. No public correction route. Test rejection of an operator override and acceptance of a validated corrected revision.

## Acceptance and operational limits

- **B1.** Publish a verified incident on A, relist through B then C with the same verified vehicle. C can earn Seller 3 while retaining the dated Car finding. Assert no A/B document, quote, listing link or seller data reaches C's API, prompt, traces, MCP or search.
- **B2.** Same plate with different VIN, missing VIN, VIN suffix only, draft, blocked identity, unverified fact and simulated listing each yield zero imported events. Changed plate with verified same VIN retains history.
- **B3.** Replay publication, race two workers, remove an upload, supersede the event and replay the stale job. Assert one effective event, no lost independent evidence, one refresh per affected revision and no event loop.
- **B4.** Inject a read failure and a transaction rollback. First publication cannot become green on failure. Preserve the last valid evaluation, retry safely and expose no partial write. Repeat migration on a fresh local Postgres database and upgrade a populated pre-051 database.
- **B5.** A later seller cannot alter a previous owner's event. Assert the correction audit survives and fresh reads use only the effective version.

NF-12, NF-13, NF-24 and NF-37. Zero added model calls and no new AWS service. Index active events by identity and date. Keep plate lookup p95 ≤300 ms and answers p95 ≤8 s. Bootstrap with an empty ledger. Historical production import, key rotation execution, operator UI and demo document creation are outside scope. Builder chooses index layout and transactional locking mechanics.
