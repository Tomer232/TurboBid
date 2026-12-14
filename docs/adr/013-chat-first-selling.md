# ADR 013 · One conversation for selling a car

13 December 2026 · Tomer confirmed chat-first selling with no Sell tab. Photo Finish supplies styling. [059](../specs/059-home-and-selling.md) and [ADR 015](015-demo-contracts.md) define the rollout and cross-service contracts.

## Context

The deployed baseline at `11972d2` distinguishes browse, search, public listing questions, a browser-only seller conversation, a complete draft form and the owner's upload page. The current listing record requires mileage, price, duration and a title. Gallery and document rows require a listing ID. A seller cannot reliably attach photos immediately after lookup and resume tomorrow. The ordinary buyer title ignores the stored seller title.

## Decision

1. Home is a deliberate reset of active buyer results. Back preserves the previous exploration. The conversation can be opened before a message. The selected car is identified by its immutable listing ID. The selected car's existing detail page owns its questions.
2. A typed plate starts a full conversational **preview**. A lookup is public and writes nothing. A guest selecting Sell returns to the revalidated preview after login. Signed confirmation of Sell this car permits private autosave. Each completed input or file then saves privately. The model may propose typed values. Server rules decide validity, missing fields, authorization and publication.
3. Add a private seller intake record before the complete listing. The UI calls both stages **Draft**. Use one stable ID through promotion. Never fill absent mileage, price, duration or photos with dummy values. Never relax a live auction constraint. Complete auction terms allow a transactional handoff to a normal private draft. Submission is always a distinct explicit action gated on accepted photos and all real requirements.
4. Build a default bilingual title from clean registry make, commercial model and year. Treat trim as a separate fact. Preserve existing 026 names for old ordinary listings without relabeling old generated text as a manual override. A deliberate new edit is visible to buyers. A generation failure cannot require a title. Never derive private data from a plate to fill a title.
5. Buyer answers describe the car, relevant uncertainty and the provenance of claims. Seller coaching stays private. A short badge indicator can show completed evidence or an actual finding. It never fills evidence gaps with an implication of safety or verified identity.
6. The account area remains a management surface. Continue, edit, upload, review, submit, recover and view progress all work in the same seller conversation. Keep deep links, checks, notifications, seller replies and the existing form as a compatibility path during rollout. Remove the navigation tab when the chat path is ready.

## Why this approach

Extending the existing listing with nullable auction fields would touch public readers, ranking, auction arithmetic and event handlers. Browser-only drafts lose progress on a device change and leave no durable upload owner. A private intake keeps those risks local to listing-service. Its costs are a migration, owner-only endpoints, orphan cleanup, concurrency tests and a handoff. Keep existing Postgres, S3, queue and worker. Use existing uploads and evaluation after handoff.

## Amendments to prior behavior

| Existing rule | Target amendment |
|---|---|
| 046 RV-2–4, W-1/2/9 | Seven ranked live cars, whole feature link, selective short badge summaries, explicit listing chat |
| 049 §§1–6, 053, W-1 | Logo clears active search and refinements. Back retains them. Purple control toggles even at zero turns. History survives both. |
| Q-4/5, 008, 031, 047 | Hide document suggestions in buyer presentation. Preserve real unanswered coverage and seller-only routing. Demo D separately governs anonymous private answers. |
| L-1/15/17, 021, 026 | Titles have a deterministic default, an optional explicit override and no mandatory typing. Existing title storage remains populated. Description generation stays optional. |
| L-5/11/13/18/19, Q-16–20, W-3/4/11–13, ADR 006 | An authenticated private intake can precede the normal draft. Explicit seller intent enables autosave. Attachments have an explicit destination. Gallery review may start early. Only confirmed complete submission starts listing and document checks. |
| Demo C, K, J1/J2 | 059 owns shared entry, sequencing and persistence. Photo evidence and public gallery approval remain with J1/J2. K supplies additional device and usability tests. |

## Rollout and consequences

Ship additive readers and storage before writers. Keep old drafts and links operable. Make new intake creation independently disableable using existing configuration conventions. Preserve resume/export through a compatible reader when creation is disabled. Do not drop a table, file reference or override on rollback. Test migration from a populated database and compatibility with the preceding web build. A failed handoff leaves exactly one resumable private record.

The previous behaviors remain the baseline until the corresponding PR lands. Tie each implementation to the requirements in 059 and synchronize the relevant rows of the current requirements and course view in that PR.
