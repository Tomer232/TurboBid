# 051c · Private corrections and missing evidence

## Goal

Implement [051](../051-disclosure-and-vehicle-history.md) AC-1, AC-2, AC-4 to AC-6, AC-8 and AC-11. Cover [course spec](../../spec.md) §3, L-5 to L-7, L-16, C-2, C-13, C-15, C-17, C-20, C-22, D-14 and NF-24. Show sellers what they can do before a finding becomes public.

## State and ownership

Use the listing's current submission, document revision and 051a evaluation. A private action belongs to one listing and one seller. Derive a stable gap identity from the missing item, ownership episode and last relevant evidence. A moving daily cutoff alone must not recreate a dismissed gap. A material new finding or newly distinct gap gets a new action. Keep action ID, evidence revision, reason code, response and time private.

| Situation | Required behavior |
|---|---|
| Missing basics, partial claims, no qualifying service | Permit publication. Show the exact missing items. A wrong licence identity, an unconfirmed uploaded licence or mileage below L-16 remains blocking |
| Ownership or last eligible service at most 24 calendar months ago, no qualifying visit | Service segment unearned. Show the gap quietly. No request, warning, penalty or notification for missed care |
| More than 24 months since the later of ownership start and last eligible visit | Ask once. Offer upload, serviced without records, stored or unused, or no service performed. Only explicit confirmation of missed service yields yellow. A response never substitutes for a verified visit |
| Material seller contradiction found while checking | Use existing checking → check_failed with a private review reason. Explain both sources, allow correction or replacement, and show the red preview. Permit acknowledgement only for a non-blocking conflict |
| Correction or acknowledgement | Retry via the existing submit path. Verify the same conflict fingerprint before accepting acknowledgement. A resolved typo leaves no warning. A changed conflict needs fresh review. A historical reversal remains a separate Car finding |
| Live listing update | Reuse live recheck without restarting or extending the auction. Present new issues privately and keep verified Car findings visible. Never hide an adverse finding by dismissing an action. No seller red from a pending review alone |

## Wire contract

- Extend the authenticated owner listing detail with `badge_actions[]` and `evaluation_revision`, including when review is required before badges are published. Each action carries opaque ID, kind, reason code, structured safe source values, missing dates with precision, acceptable document types, affected groups, consequence, allowed choices and dismissal state. Deduplicate shared requirements across both badges. The listing owns the single list. Badge-level nudges remain for older clients.
- Add authenticated `PUT /api/v1/listings/{listing_id}/badge-actions/{action_id}` with `{evaluation_revision, choice}`. Allowed values depend on kind: `dismiss`, `reopen`, `serviced_without_records`, `stored_unused`, `missed_service`, `acknowledge_conflict`. Confirm consequential choices explicitly. Response 200 returns current revision and actions. An identical replay of an accepted choice on the same evidence returns the prior effect without duplicate events. Different stale requests return 409 `stale_badge_action` and require a refresh.
- Return 401 signed out, 404 for foreign or nonexistent listing/action, 409 for closed or invalid state and 422 for an unsupported choice. Lock and verify the listing, action and evidence version together. Use the existing structured error envelope. Update OpenAPI and web types together.
- Use existing upload, document recheck, editable listing update and submit paths. An upload does not grant credit until validated. Acknowledging a conflict cannot modify a fact. For re-evaluation enqueue a single revision-bound outbox event. A private action never appears in the buyer detail, logs, MCP, assistant prompt or card. A public finding based on explicit seller confirmation must identify the seller as its source without publishing the dialogue.

## Tests and limits

1. Two badges need the same evidence. Return one action. Dismiss, re-evaluate tomorrow, reopen, upload and verify removal. No points on dismissal.
2. Exercise 24 months exactly, one day later, unknown ownership and a later invoice. Preserve older visits. Test every choice, changed evidence, duplicate clicks and a stale tab.
3. Enter 60,000 vs a dashboard reading of 85,000 with a lower registry floor. Correct and retry, then separately acknowledge and retry. Test that neither path can override an earlier verified 100,000 reading or a wrong VIN.
4. Test owner isolation, closed auction, late worker completion, recheck during bidding and redaction in every buyer response. The Audi gets a single request for the uncovered period rather than a request for the previous owner's papers.

Zero extra model calls for actions, zero duplicate notifications on replay. NF-12 to NF-17 apply. No general dashboard redesign or free-text adjudication. Builder owns component boundaries and table/index mechanics.
