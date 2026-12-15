# 065D · Mixed uploads and mileage recovery

## Goal

Handle one drop or selection of photos, optional licence and optional meter. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies B C. Scope is web seller.

## Functional requirements and interfaces

L-11/14/16, D-4, Q-20, DJ-3. Each paragraph below is required.

Call C per file. Show progress, removal, correction and retry. Use /sell/drafts/{id}/files with purpose gallery, document for paperwork and odometer for meter. Preserve document consent where required. Unknowns wait privately for a choice. Hold mismatched licence for replacement or removal. No failed inspection defaults to gallery. Prevent evidence appearing in cover or public photos. Prefer first suitable exterior and save gallery_order.

Inspect at most two concurrently. Commit in selection order using B’s revision discipline. Preserve successful siblings. Signal settled once current files finish or are deliberately skipped. Apply valid km only after successful meter upload. Label source. Ask once for absent, conflicting, deleted or implausible readings. Preserve explicit typed corrections. Reconcile resumed files and late results by draft and file identity.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

D1. Select four photos, licence and meter in arbitrary order. Verify destinations, cover, editable km and no extra questions. Photos alone trigger one km prompt and no paperwork prompt.

D2. Test reversed completion, removal during upload, partial retry, plate switch, conflicting meters, old licence km and wrong licence. Failed optional file can be skipped.

## Out of scope and open implementation decisions

No badge changes. Builder owns progress rendering pending design.
