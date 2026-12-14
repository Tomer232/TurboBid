# 059E · A title is always supplied for the seller

Read the [queue and shared delivery rules](../059-home-and-selling.md) and [ADR 013](../../adr/013-chat-first-selling.md) before starting. They are part of this assignment.

## Goal and baseline

Request 8. Course §§3, 5, 6, 8, 9. L-1/15/17, W-1–4/11, I-1–13, NF-1/24/26/32/35. Read 021, 024, 026 and 055. Compare `web/src/lib/buyer-listing.ts`, `listing-fields.ts`, `components/sell/ListingForm.tsx`, `ListingText.tsx` and `sell-chat/SellSummary.tsx` with listing-service `schemas.py`, `models.py`, `listings.py`, `listing_text.py` and `listing_card.py`. Buyer pages derive a name. Form and create validation require a title. Chat creation currently disappears on writing failure or import.

## Requirements and contract

- **AT-1** The server supplies an immediate, reproducible default from clean registry make, commercial model and year. Example **Audi Q3 2024**. Keep model digits and acronyms. Normalize whitespace. Remove only whole duplicate make/year tokens. Omit empty fields, country suffixes and raw model codes. Show trim separately. No seller input, Bedrock, mileage or description dependency. Use the same rule for chat, ordinary create and recovery form.
- **AT-2** When too little safe identity exists, use available safe fields and year, otherwise a localized neutral “Imported vehicle” / “רכב ביבוא אישי” for a personal import or “Vehicle listing” / “מודעת רכב” for other sparse records. Never include plate, VIN or assumed specs. Keep within existing 5–120 character storage rules using whole components and the neutral fallback. Persist both locales. Unavailable data is never invented.
- **AT-3** Add an explicit title source to DTOs and storage. Legacy rows retain 026 display, including the existing personal-import fallback. Never guess which old generated title was an intentional edit. New auto rows render the persisted deterministic title. Only an explicit Edit title save creates a manual override. Handle each language independently with a generated fallback for the other. Reset restores the automatic value. Use an additive migration with a legacy default and compatibility for previous clients.
- **AT-4** For `POST /api/v1/listings` make title omission or blank content valid. Distinguish old clients supplying generated text from the new explicit override. Proposed new optional `title_overrides` contains per-language manual strings. Create without the new field from an old client with nonblank legacy title retains legacy display and storage. New clients omit the old generated title. On PATCH omission means unchanged, an explicit null for one locale clears that override, and nonblank manual text obeys length and existing input rules. Reject conflicting legacy and new commands. Reuse the same service for F/G. Regenerate OpenAPI and client types.
- **AT-5** Only preview exposes **Edit title**, collapsed by default, with Save, Cancel and Restore automatic. No mandatory title, no edit in the main question order. Invalid optional edits stay editable with a Cancel path. Description writing can run independently once eligible. Its timeout, unsupported import or empty text must never block draft creation or send the user to a form. A late generated result cannot overwrite deliberate edits. Continue protecting independent seller description text.
- **AT-6** All buyer-visible names use the selected title consistently in gallery, detail, search, masthead, questions, notifications and share metadata. Do not let an arbitrary title change registry filters, price, identity checks, vehicle names used as evidence or AI facts. Prefer one display helper, avoid appending the year twice in the masthead.

## Acceptance tests

1. **E1** New chat and form both create a listing without opening title controls. Test omitted, blank, sparse, bilingual, acronyms, make-in-model, repeated year and personal import. No raw identifier, blank page heading or manual-title error.
2. **E2** Simulate timeout, invalid model result, offline text service and slow result after manual edit. Draft remains usable with automatic title and optional description. No extra model call to build a title.
3. **E3** Manual HE-only, EN-only and both, Cancel, clear one override, reset, refresh, locale switch and reopen. Verify preview equals persisted buyer display. Reject invalid length and unauthorized edits. Old fixture titles and old client create/update behavior remain compatible.
4. **E4** Run existing `buyer-listing.test.ts`, `test_listings_create.py`, `test_sell_form_listing.py`, `test_listing_text.py`, `selling.spec.ts` and `sell-chat.spec.ts`. Include upgrade from populated rows and compatibility rollback. Remove old assertions requiring human input. Keep validation coverage for deliberate edits.

### 056F integration for E3 and E4

The publication payload in `services/listing/src/listing/public_events.py` reads both stored titles. Compare the title on the published detail with the two language values in `listing.live`, replay and the recent publications list for the same revision. Exercise an automatic title, a single-language override, restoration before publication and a legacy title. Keep the event snapshot stable on replay. Verify that the match fields still come from registry facts when the seller changes the title. Run the affected live event and match tests alongside E4.

For new automatic and edited titles, compare the localized heading with the stored title, notification and event. Check the listing page's separate seller text block too. A title already shown as the heading must not appear again above the description. Keep the description intact. For unchanged legacy listings, AT-3 and ADR 013 preserve the 026 heading, which can differ from the seller text. Include a fixture with two deliberately different values. Verify the legacy heading independently and compare the existing stored title fields across the detail response, notification and event. Keep the personal import case. This check requires no rewrite of old titles, notifications or event snapshots.

### E3 editor corrections after review of `56ec905`

1. Restoring one language sends only its null override. If the other language has an unsaved change, keep the editor open with that exact text, including invalid text. Refresh the restored value and source. Save must then send only the outstanding edit. Cancel discards it without undoing the completed restore. With no other edits the existing collapse behavior can stay. Give the two restore actions distinct accessible names that include their language in both locales.
2. Prevent input loss while a save or restore is pending. Lock both fields and mutation controls until completion, preserve input on failure and permit retry. A delayed result must never bring a previous draft back after reset or replace a different listing. Scope the editor and response to the draft. Preserve newer unrelated chat changes.
3. Compare normalized values on both sides. Open and Save without changes must send no PATCH, even for a legacy title with repeated spaces. An edit to one language must preserve the other's exact stored text and source. Count normalized Unicode code points as the API does at the 5 and 120 boundaries.
4. Exercise both locale orders, both preview surfaces, success, failure, cancellation, a held response and switching away. Check actual PATCH bodies and the visible values after reopening. Keep all existing valid assertions. No API or schema change.

### E3 follow-up on `4cb1a58` · Two writers on one draft

Open a draft and leave Hebrew untouched. Update Hebrew through a separate authorized request on the same draft. Restore English in the original editor. The PATCH reply includes the newer Hebrew text. The editor compares its old copy with that reply, incorrectly marks Hebrew as edited and offers to save the obsolete text over the newer version. This reproduced on the draft page in both locales.

Distinguish edits made in this editor from changes observed on the server. Track the values at edit start or an equivalent per-language edit record. Only a local, meaningful change can be carried through restore or sent by Save. Adopt fresh values and sources for untouched languages, including after a prop refresh. When no actual edit remains, collapse after a restore. Keep a deliberate edit exactly as typed, including invalid text, until saved or cancelled. Reverting to the original text or changing only whitespace must not create an edit. Reset the comparison point after a successful restore.

Test both language directions, a parent refresh with the editor open, a fresh response during restore and real unsaved edits. Include the browser reproduction with an independent write and exact request bodies. Reopen and confirm the newer untouched title survived. Verify both the dashboard and chat integrations. This covers independent edits to different languages. Keep the existing API and its policy for competing intentional edits to the same language.

## Bounds and decisions

Local derivation ≤20 ms per title in fixture tests. No new network call or live history rewrite. Preserve the existing edit policy after publication. Builder owns migration representation and reusable normalization. The seller can always decline editing and continue.
