# 065J · Bid from conversation with confirmation

## Goal

Prepare an exact bid for the chosen car and send it only on confirmation. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies I. Scope is web auction.

## Functional requirements and interfaces

B-1–3/14, U-5, DJ-8. Each paragraph below is required.

Consume H bid intent and immutable target. Refresh listing eligibility, auction state and minimum. If no amount ask “כמה תרצה להציע?” with current price and server minimum. Keep target across numeric reply. Whole ILS including separators and Hebrew thousands. Invalid or too low keeps correction in chat. Never auto-raise. If amount supplied skip the question. Missing or ambiguous car resolves first while keeping amount.

Reuse BidForm controls, recovery and existing POST /listings/{id}/bids. Inline confirmation shows thumbnail, identity, year, exact ₪ amount, confirm, edit and cancel. Only explicit confirm sends. Bind account, ID, amount and current auction state. Invalidate on changed target, logout, Buy, new search, close or stale minimum. Login return requires revalidation and fresh confirmation. Lock double click. Read back uncertain outcome before offering retry. Update all copies, history and standing from server events. Claim leadership only when supported.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

J1. After Mitsubishi Q&A “תציע עליו” then “88,000” asks once. Direct “תציע 88000 על המיצובישי” skips amount. Check exact request after confirm only. “מה המחיר?” never bids.

J2. Test edit, cancel, ambiguous target, own car, guest, below minimum, competing bid, closed, timeout and duplicate confirm. Existing minimum and bid latency rules remain.

## Out of scope and open implementation decisions

No autonomous bidding or auction engine changes. Builder chooses shared control extraction.
