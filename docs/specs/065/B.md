# 065B · Seller intake and conversation

## Goal

Collect a plate and price while preparing a resumable private draft. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies A. Scope is web seller.

## Functional requirements and interfaces

Q-16–19, L-1–4/16/18–20, DJ-2. Each paragraph below is required.

For explicit sale plus plate or a plate in Sell ask “באיזה מחיר לפתוח את המכירה?” while registry data loads. Accept early price only for that plate. Skip known fields. Show make, model, trim, year, colour, safety and equipment as available. Use existing intent and /sell/turns, /registry/plates/{plate} and owner /sell/drafts start, read and patch. Never pass intake ID as a listing ID. Explicit sale authorizes private autosave after sign-in. Bare public lookup never writes. Resume existing owner destination. Respect disabled writes and listing status.

Default new terms to 7d, no reserve, whole ILS. Parse separators and Hebrew thousands. Apply existing bounds. After price request photos and mention optional licence and meter together. Accept typed km anytime. Do not ask for optional terms.

**Registry reading as the starting km (Tomer, 16 Dec 2026).** When the lookup returns `last_test_km` and the draft holds no km (a new car, or a resumed draft saved without one), the draft's km becomes that reading and the conversation says so once, with the reading and its test date, and invites a higher number: “במאגר משרד התחבורה רשומים {km} ק״מ, מהטסט השנתי ב-{date}. אם הרכב עבר יותר, כתבו לי.” (English alongside). The km question is not asked for that car and Publish is not blocked on km. The reading is saved by the same rules as a typed km: nothing is written before the explicit sale and sign-in. A typed km or a meter reading that is not lower replaces it; a lower one is refused with `mileage_below_registry` as today and the reading stays. When a meter reading is withdrawn, the km goes back to the registry reading instead of empty. A resumed draft that already holds a km keeps it and gets no line. Without `last_test_km` (never tested, personal import) nothing changes: after attachments settle ask “כמה ק״מ הרכב עבר?” if unresolved. The source lives in the browser only, as typed and meter do; no endpoint, schema or stored field changes.

Own web controller for intake ID, revision, pending field, files settled, reading, saved edits and recovery. Serialize writes and reuse operation IDs on retries. Reload conflicts. D sends upload events and E consumes saved state. Keep legacy path until K.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

B1. Delay lookup and type price early. Test combined plate/price, correction, invalid or already listed plate, login return, refresh and stale revision. No values cross vehicles.

B2. Numeric follow-up fills only pending field. Test lower bound, typed km, no meter and explicit duration/reserve overrides surviving reload.

B3. Registry reading. A car with `last_test_km` 79,800: the draft's km is 79,800 with no km question and no km publish blocker, and the line with the reading and date appears once, in Hebrew and English. Typing 85,000 makes it 85,000; typing 70,000 is refused with `mileage_below_registry` and it stays 79,800. A meter reading of 90,000 replaces it, and removing that meter returns 79,800. A resumed draft with a saved km keeps it with no line; a resumed draft without one gets the reading. A car without `last_test_km` is asked as before. Before sign-in nothing is written. Reload keeps the km and does not repeat the line.

## Out of scope and open implementation decisions

No upload implementation or new storage. Builder chooses state container.
