# 065C · Identify files and read current kilometres

## Goal

Identify each file privately before it can enter the gallery. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies —. Scope is listing + agent.

## Functional requirements and interfaces

D-4, L-11/16, Q-20, NF-19, DJ-3. Each paragraph below is required.

Add owner POST /api/v1/sell/drafts/{draft_id}/inspect-file, multipart file, no storage. Check draft write gate, owner, upload type/size limits and rate controls before inference. Internal POST /internal/v1/sell/inspect-file accepts validated image. Return kind gallery, licence, odometer, document or uncertain, mileage_km integer or null, plate_match match, mismatch or unknown and nullable reason code. Compare extracted plate inside listing-service and never expose digits. Existing 404 for inaccessible draft, existing validation errors and 503 on reader failure.

Route supported PDFs privately as documents. For JPEG/PNG use approved Sonnet vision. Paper, meter or mixed image cannot default to gallery. Read only unambiguous total km, never trip, historical test, miles or guessed digits. Validate output. No raw content, identifiers or OCR text in traces. No-store. Existing post-submit checks remain authoritative. Regenerate both contracts.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

C1. Mock exterior, licence match/mismatch, meter vs trip, glare, miles, PDF, invalid bytes, hostile text, malformed output and timeout. Assert null on uncertainty and no writes.

C2. Other owner rejected before inference. At most one call per image, zero per PDF. Bound to 12 s then manual recovery. Test both contract ends.

## Out of scope and open implementation decisions

No full document extraction or migration. Builder owns prompt wording and internal encoding.
