# 051 · Seller disclosure and vehicle history

Approved product rules, 12 Dec 2026. [ADR 011](../adr/011-disclosure-and-vehicle-history.md) records the decisions. The following build specs define the target behavior. Implementation and rollout are pending.

| Order | Build spec | Responsibility | Depends on |
|---|---|---|---|
| 051a | [Evidence and verdicts](051/a-evaluation.md) | Reader, ownership dates, scoring and reason tests | Existing 047 baseline |
| 051b | [Retained history](051/b-history.md) | Identity, independently verified events, correction and isolation | 051a |
| 051c | [Private actions](051/c-seller-actions.md) | Seller corrections, acknowledgements and service prompts | 051a, 051b |
| 051d | [Publication and ranking](051/d-publication.md) | Consistent revisions, contracts, AI, MCP and search | 051a–c |
| 051e | [Buyer and seller UI](051/e-interface.md) | Shield, Car finding, bilingual detail and seller workflow | 051c–d, test with 049 |

One PR per row. Keep new decisions behind the existing public behavior until the complete local flow passes AC-1 through AC-15. The detailed interfaces below are refined by the linked specs.

## 1. Goal

In the [course spec](../spec.md) sections 2–5, give sellers credit for what they disclose and buyers a dated account of what checks establish. Preserve verified vehicle events through resale without opening another listing's documents to retrieval.

## 2. Functional requirements

Apply [requirements](../requirements.md) §6 with 037b, 041, 045 and 047 for unchanged rules. Evaluate both badges from the same snapshot. Keep findings, gaps and notices even when a higher-priority finding sets the colour.

```mermaid
flowchart LR
    R[Registry] --> V[Validate identity and dates]
    U[Current uploads] --> V
    V --> S[Seller groups for this ownership]
    V --> C[Car findings]
    H[(Verified vehicle events)] --> C
    V -->|Eligible events from published listings| H
    S --> B[Reasons, rank and public summary]
    C --> B
    S --> A[Private next action]
    C --> A
```

### Seller and dates · C-3, C-5, C-8, C-12, C-17, C-18

1. Use the verified licence date when consistent with the registry ownership month. Otherwise use the known month with month precision. Never order two owners by position within a tied month. If neither source establishes ownership, request clarification and leave coverage incomplete. Earlier records remain useful to Car.
2. **Right segment, basics.** Require an accepted licence matching the registry and an accepted odometer photo consistent with the current entry and dated evidence. A registry reading cannot substitute for the photo. Preserve D-10 and C-8. The shield concerns disclosure. It does not certify the seller's identity or independently confirm photo mileage.
3. **Left segment, routine service.** One dated routine service during current ownership within the last 24 calendar months earns the segment. Keep older visits and reward distinct visits. A body repair alone does not count. After 24 months from ownership start or the latest documented routine service, whichever is later, ask once about the gap. At exactly 24 months the service still counts. Do not infer a manufacturer's schedule.
4. **Top segment, claims.** Intersect qualifying intervals with the period from the later of ownership start and today minus three calendar years through today minus 30 days. Clip each at issue date and merge overlaps. Keep the 037b 31-day tolerance only when positive evidence covers some of the requested period. An empty window or zero observed days earns no segment and cannot make Car green. Report actual covered dates separately from tolerated gaps. Do not ask for future evidence or prior-owner records.
5. No basics means a grey dash. Otherwise display 1 plus the two earned additional segments. A verified incident still earns disclosure credit. A confirmed unresolved seller contradiction overrides the green appearance. Preserve the level and completed groups in detail. Never transfer segments from another seller.

### Findings · C-4, C-6, C-7, C-9, C-10, C-20

Use the priority table in §6. A dated higher reading followed by a lower one remains a Car finding even if the current seller accurately disclosed both. Never infer a rollback from one reading. For a verified earlier event, describe the event without attributing it to the current seller.

| Evidence | Decision |
|---|---|
| Registry colour, tyre-size or LPG change | Name the modification as context. Do not infer collision or structural damage |
| Vehicle licence explicitly records repaired and inspected safety damage | Preserve the repair date and exact type of finding. Never infer a collision date or an unresolved fault |
| Repair record explicitly limits work to cosmetic damage | Notice only when the incident is matched and nothing contradicts the limited scope |
| Partial claim, unspecified body repair, ambiguous link or unclassified collision | Yellow. Do not label a generic claim as an accident |
| Established serious structural damage, serious inspection fault or other red rule | Red takes priority over notices and incomplete coverage |

Require explicitly documented cosmetic work only, such as superficial paint or scratch repair. A zero depreciation value, part name, small bill, seller explanation or model judgement alone cannot qualify. An unrelated cosmetic invoice cannot clear a claim. Retain yellow when uncertain.

### Private seller flow · L-5 to L-7, L-16, D-14, C-13, C-22

- During upload, show the conflicting fields and their sources privately. Offer correction, replacement and recheck. For a non-blocking, substantiated conflict, preview the red consequence before the seller chooses to proceed. Use the existing retry path. Wrong vehicle identity, an unconfirmed uploaded licence and mileage below the registry floor retain their existing blocks. A failed read is never proof of dishonesty.
- After a successful correction, discard the obsolete input from scoring. Keep independently verified evidence. Buyers get the final finding and its support. They never receive the editing dialogue.
- For a long gap ask whether the seller has later records. Offer upload, serviced without records, stored or unused, or no service performed. Record the seller's confirmed choice. Missing paperwork and storage leave a gap. Attribute any published explanation to the seller. Explicitly confirmed missed care yields a yellow Car finding unless a stronger finding applies. A free-text model inference cannot trigger that finding.
- Combine duplicate requests across Seller, Car and mileage. Show missing dates, alternatives, one upload action, expected disclosure benefit and “I don’t have it”. Dismiss for that gap without granting credit. Allow reopening. Refresh after recheck, including on a live listing.

### Retained facts · C-21, D-12 to D-17, Q-2, NF-24, NF-37

Accept only validated, vehicle-matched events from genuine published listings. Keep dated independent mileage readings, service and repair events and supported incident facts. Do not persist a badge colour as an enduring vehicle fact. Re-evaluate transient status such as open recalls from current evidence. Quarantine uncertain matches. Never join on plate alone, model similarity or a VIN suffix.

Only a corrected, independently validated source revision may invalidate or supersede a retained event. Keep the provenance chain. Withdrawal of a file removes that listing's document evidence under D-15. Established history needs an explicit invalidation when the source was wrong. Recompute affected live summaries after a correction. A later seller cannot edit another seller's events. Keep documents, chunks, quotations, private fields, seller statements, identities and insurance details outside the shared record. ADR 010 remains in force for buyer answers.

### Presentation and ranking · C-14, C-16, W-1 to W-4, W-9, I-6

Use the Photo Finish paper background. No tinted tiles or continuous outer stroke. The three separated strokes form the shield. Pair the number or dash with a disclosure label and show the Car symbol and finding beside it. Use compact labelled indicators on search cards. Expand on tap or keyboard activation to reveal reasons, dates, sources and limits. Show material findings without expansion. Preserve the due-diligence notice. Test English and Hebrew RTL at 320, 390 and 1280 CSS pixels.

Rank red below non-red. Within comparable results reward higher disclosure, then more distinct routine service visits, then the larger actual fraction of the requested claims period covered. Count overlapping days once and never award volume credit for repeated copies. Earlier history is a bonus only. Search, filters, listing cards, notifications, MCP and AI must use the same evaluation revision.

## 3. Non-functional requirements

NF-12 to NF-17, NF-24, NF-37 and NF-40 apply. Checks p95 ≤90 s for five documents, plate lookup p95 ≤300 ms and answers p95 ≤8 s at the existing demo scale of 20 concurrent users and 200 listings. Zero added model calls for ranking, history reuse, nightly evaluation or badge rendering. A missing or failed history read cannot produce a new green verdict. Retry safely without losing the last good evaluation or duplicating an event. Local Postgres and mocked external services only for development. Keep offline timings distinct from live measurements.

## 4. Interfaces and delivery order

1. **Listing service and reader.** Extend validated facts with repair scope, repair date and licence safety annotations. Add a vehicle-event store keyed by an internal vehicle identity backed by a verified full VIN, with event kind, value, occurrence date and precision, source type, source revision and supersession status. Enforce idempotency per source revision and fact. Never expose the identity key. Start with validated new events. Do not silently import past demonstrations.
2. **Contracts.** Extend `BadgeColourOut` and `BadgeOut` with nullable Seller level and a public headline code. Include completed groups and actual coverage intervals in detail. Expose a single private action list on the owner listing detail, keyed by missing item and period. Reuse document upload and recheck. A seller-only response write includes listing, action, revision and choice. Reject stale decisions. Publish changes through the existing outbox and refresh rank, search card and notifications even on level-only changes. Regenerate OpenAPI at implementation.
3. **Web and answers.** Consume structured reasons with bilingual labels and formatted dates. Keep private actions out of buyer payloads and search. Earlier events reach AI through safe current badge reasons only. No cross-listing document lookup.

## 5. Acceptance criteria

| ID | Case | Expected |
|---|---|---|
| AC-1 | Registry and one gallery photo, then matched basics | Grey dash becomes Seller 1. Car stays grey in the absence of history or findings |
| AC-2 | Audi, July 2024 ownership, matched basics, two qualifying visits, claims evidence beginning August 2026 | Seller 2, Car grey, partial history. Ask once for the missing earlier period through July 2026. No insurer identity in the buyer view |
| AC-3 | Complete AC-2 with clear history, then separately with a documented significant repaired collision | Seller 3 in both. Car green in the first case and yellow in the second, assuming no stronger finding |
| AC-4 | Ownership since 2005, visits through 2019 only | Keep the visits. Prompt for later service. No missed-care finding from absence. Ask for at most three years of claims |
| AC-5 | Routine service one year plus a week ago, exactly 24 months ago, then one day past 24 months | First two earn service. Last prompts without erasing history. Repeating the same invoice adds no credit |
| AC-6 | Ownership began this month or the checkable period is 11 days. No claims evidence | No automatic green. No request for the previous owner's evidence |
| AC-7 | Earlier verified collision, intervening owners, current complete disclosure and clear history | Seller 3. Car retains the dated finding. Only current listing evidence is retrievable. Different VIN using the same plate inherits nothing |
| AC-8 | Corrected typo, unresolved seller discrepancy, historical mileage reversal, wrong VIN | Respectively clear, warn before red, preserve Car red, block. Replaying stale results cannot restore the typo |
| AC-9 | Tyre change, cosmetic-only repaint, ambiguous claim, documented serious damage | Respectively notice, notice, yellow, red. Neither notice alone can promote grey to green |
| AC-10 | Retries, duplicate uploads, source correction and simulated incident followed by genuine relisting | One event per fact, correction propagates, no simulated event or document crosses into genuine data |
| AC-11 | Buyer and seller, both locales and all three widths | No clipping, keyboard and touch access, verbal equivalents, one prompt per gap. AI distinguishes seller statements, verified dates and unknown periods |
| AC-12 | Recent ownership and no recorded routine visit, at exactly 24 months and the next day | No segment in either case. First prompt on the next day only. No yellow solely for missing records |
| AC-13 | Claim plus an unrelated paint receipt, then an explicitly linked cosmetic-only report, then contradictory serious damage | Yellow, notice only, red. The notice alone never grants green |
| AC-14 | File withdrawn, operator request, unvalidated replacement, independently validated correction for the same event | Only the last can invalidate retained evidence. Keep an audit trail and refresh affected listings |
| AC-15 | Comparable non-red cars at the same disclosure level, three visits and 40% coverage versus two visits and 90% | Three visits win. Equalize visits and 90% wins. A duplicate invoice changes neither result |

## 6. Out of scope

Full dashboard redesign, a police lookup, document authenticity checks, per-manufacturer service schedules, creating demonstration files, production backfill and deployment.

## 7. Decisions and implementation discretion

Tomer confirmed the four remaining product decisions on 12 December. A recent owner without a qualifying service sees an unearned segment and no prompt through month 24. Only an explicitly matched cosmetic-only record can reduce an incident to a notice. Only an independently validated corrected source revision can invalidate a retained event. At equal disclosure, distinct service visits precede actual claims coverage. Builder chooses indexing, component boundaries and test layout within the linked contracts.
