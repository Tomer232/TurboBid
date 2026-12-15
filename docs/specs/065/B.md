# 065B · Seller intake and conversation

## Goal

Collect a plate and price while preparing a resumable private draft. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies A. Scope is web seller.

## Functional requirements and interfaces

Q-16–19, L-1–4/16/18–20, DJ-2. Each paragraph below is required.

For explicit sale plus plate or a plate in Sell ask “באיזה מחיר לפתוח את המכירה?” while registry data loads. Accept early price only for that plate. Skip known fields. Show make, model, trim, year, colour, safety and equipment as available. Use existing intent and /sell/turns, /registry/plates/{plate} and owner /sell/drafts start, read and patch. Never pass intake ID as a listing ID. Explicit sale authorizes private autosave after sign-in. Bare public lookup never writes. Resume existing owner destination. Respect disabled writes and listing status.

Default new terms to 7d, no reserve, whole ILS. Parse separators and Hebrew thousands. Apply existing bounds. After price request photos and mention optional licence and meter together. Accept typed km anytime. After attachments settle ask “כמה ק״מ הרכב עבר?” if unresolved. Registry is only a lower bound. Do not ask for optional terms.

Own web controller for intake ID, revision, pending field, files settled, reading, saved edits and recovery. Serialize writes and reuse operation IDs on retries. Reload conflicts. D sends upload events and E consumes saved state. Keep legacy path until K.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

B1. Delay lookup and type price early. Test combined plate/price, correction, invalid or already listed plate, login return, refresh and stale revision. No values cross vehicles.

B2. Numeric follow-up fills only pending field. Test lower bound, typed km, no meter and explicit duration/reserve overrides surviving reload.

## Out of scope and open implementation decisions

No upload implementation or new storage. Builder chooses state container.
