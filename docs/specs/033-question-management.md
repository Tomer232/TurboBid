# 033: Remove a question, edit a reply, and readable fact citations

## 1. Goal

The public Q&A of a listing stays under the control of the two people who wrote it, and an answer's evidence reads like the listing page, not like a database row. Implements `docs/spec.md` AI section; adds Q-21 and Q-22 to `docs/requirements.md`; amends spec 030 RA-4 and spec 032 RE-5.

Decided by Tomer on 8 Dec: the seller can delete a question on their listing and edit their own reply, and a fact citation shows its readable label.

Why now: the live Audi carries 19 test questions with no way to remove one, a seller who mistypes a public reply cannot fix it, and a registry citation shows `safety.reverse_camera: true`.

```mermaid
flowchart LR
    subgraph page[Listing page, Q&A]
      Q[question card]
    end
    S([seller]) -->|Remove, Q-21| Q
    A([asker]) -->|Remove own, Q-21| Q
    S -->|Edit reply, Q-22| Q
    Q -->|DELETE /questions/id| L[listing-service]
    Q -->|PATCH /questions/id/reply| L
    L -->|removed_at / new reply text| DB[(listing.questions)]
    DB -->|not removed only| PUB[public list, awaiting-reply list]
    DB -->|not removed, current reply text| CTX[answer context, Q-9]
```

## 2. FR

### Remove a question

- **Q-21, QM-1.** The listing's seller removes any question on their listing; the asker removes their own question. Anyone else gets `403`. The question must be in a status the public list shows (`answered`, `partly_answered`, `not_provided`, `answered_by_seller`).
- **QM-2.** Removal is a mark on the row (`removed_at`, `removed_by`), not a row delete. A removed question is gone from: the public list and its `total`, the seller's awaiting-reply list, and the seller statements the assistant reads (Q-9). Removing it twice, or acting on it in any other way (reply, edit), is `404 question_not_found`.
- **QM-3.** A removed question still counts toward the asker's rate limit (Q-8), so removing does not buy more questions.
- **QM-4.** No notification and no event is sent for a removal. A `question_forwarded` notification the seller already has keeps existing; its link opens the listing, where the question no longer is.
- **QM-5.** Removal works while the listing is `live`. On a closed listing it is `409 listing_closed`: the Q&A a sale was decided on stays as the record.

### Edit a reply

- **Q-22, QM-6.** The listing's seller replaces the text of their own published reply. Only a question in `answered_by_seller` can be edited; anything else is `409 question_not_answered_by_seller`. Same text rules as the first reply (`ReplyIn`).
- **QM-7.** The edit keeps `seller_replied_at` and sets `seller_reply_edited_at`. The page shows the reply as edited, with the edit time. The earlier text is not kept and not shown.
- **QM-8.** Later answers read the current text (Q-9). No notification is sent for an edit.
- **QM-9.** Same listing rule as QM-5: `live` only, else `409 listing_closed`.

### The page

- **QM-10.** On the listing page a question card shows **Remove** to the listing's seller and to the question's asker, and **Edit reply** to the seller on a question they replied to. Signed-out visitors and other users see neither.
- **QM-11.** Remove asks for confirmation in the existing dialog pattern, naming that it cannot be undone. After it succeeds the card leaves the list without a page reload and the question count drops by one.
- **QM-12.** Edit reply opens the reply text in the existing reply form, prefilled; saving shows the new text and the "edited" mark without a reload; cancel changes nothing.
- **QM-13.** The seller's awaiting-reply page gets Remove on each question, with the same confirmation.
- **QM-14.** Every new string exists in Hebrew and English, and the controls work in RTL. A failed call shows the problem message in the existing way.

### Readable fact citations

- **CL-1 (amends 030 RA-4, 032 RE-5).** A citation of kind `fact` whose fact the listing lists shows `<label>: <value>` in place of the raw quote: the localized fact-name label (`fact_names`, including the nested `safety` and `finding` names, and new labels for the four change flags `flag.structural_change`, `flag.lpg_added`, `flag.colour_changed` and `flag.tyre_changed`) and the value as below. The source line under it (document and page, registry and date, or seller) stays as today.
- **CL-2, values.** `true` and `false` read "Yes" and "No" in the page's locale. A value with an existing label map (fuel, gearbox, owner type, and any other the page already localizes) shows its label. A date, a mileage or another number shows in the page's locale format, the way the listing page words the same fact (changed 10 Dec 2026, Tomer: raw ISO dates such as 2025-07-31 read as a defect). A tyre size, a VIN, a plate or any other text shows as stored. Every value is wrapped for bidi as the quote is today.
- **CL-3.** A fact citation whose fact name has no label, or whose fact the listing no longer lists, shows the stored quote exactly as today. Citations of the other kinds (`document`, `statement`, `badge`, model statistics) do not change.
- **CL-4.** The stored answer and the quote check (Q-3) do not change. This is display only.

## 3. NFR

- **Security.** Both endpoints need a session; the owner checks run on the server (seller of the listing, or asker for removal). A user id is never taken from the request body.
- **NF-24.** A removed question's text, answer and reply are returned by no public or seller endpoint.
- Each endpoint answers in under 300 ms at p95 on the instance; no model call, no new dependency or AWS service.
- The migration only adds nullable columns, and its downgrade drops them.

## 4. Interfaces

Listing migration 0019, after 0018, on `listing.questions`:

| Column | Type | Meaning |
|---|---|---|
| `removed_at` | timestamptz, null | set when removed |
| `removed_by` | uuid, null, FK `users.id` | who removed it |
| `seller_reply_edited_at` | timestamptz, null | set by each edit of the reply |

Endpoints, both regenerating `contracts/openapi/listing.json`:

| Call | Success | Errors |
|---|---|---|
| `DELETE /api/v1/questions/{question_id}` | `204` | `401 not_authenticated`, `403 not_owner`, `404 question_not_found`, `409 listing_closed` |
| `PATCH /api/v1/questions/{question_id}/reply`, body `ReplyIn` | `200 QuestionOut` | `401`, `403 not_owner`, `404 question_not_found`, `409 question_not_answered_by_seller`, `409 listing_closed`, `422 validation_error` |

`QuestionOut` gains `asker_id: uuid` and `seller_reply_edited_at: datetime | null`. The asker's email is still never returned.

`ListingFactOut` gains `value`, the stored fact value (added 8 Dec after a Builder question). The web shows CL-1 from this value, never by parsing the quote, so it does not depend on agent-service's source text. Every such value is already public in the listing response.

The web proxy must route both calls; check the deploy-files test covers the new method and path.

## 5. Acceptance criteria

1. **AC-1** The seller removes an `answered` question: `204`; the public list no longer has it and `total` is one lower; the row still exists with `removed_at` and `removed_by`.
2. **AC-2** The asker removes their own question: `204`. A third signed-in user gets `403 not_owner`; a signed-out caller `401`.
3. **AC-3** A removed `not_provided` question is absent from the seller's awaiting-reply list; replying to it is `404`.
4. **AC-4** A removed `answered_by_seller` question is absent from the seller statements of the next answer request (Q-9).
5. **AC-5** QM-3: an asker with 30 questions on one listing in the hour (QA-2), one of them removed, still gets `429` on the next.
6. **AC-6** Removing a question twice is `404`; removing on a closed listing is `409 listing_closed`.
7. **AC-7** The seller edits a reply: `200`, new text, `seller_replied_at` unchanged, `seller_reply_edited_at` set; the next answer request carries the new text. The asker and a third user get `403`; a `not_provided` question gets `409 question_not_answered_by_seller`; an empty or over-long text `422`.
8. **AC-8** No outbox event is written by a removal or an edit.
9. **AC-9** Browser, Hebrew and English: the seller removes a question through the confirmation and the card disappears; cancel keeps it. The asker sees Remove on their own question only. A signed-out visitor sees no control.
10. **AC-10** Browser: the seller edits a reply; the new text and the "edited" mark show without a reload.
11. **AC-11** Browser: on the awaiting-reply page the seller removes a question and it leaves the list.
12. **AC-12** CL-1, CL-2: in Hebrew and English, an answer citing `safety.reverse_camera` shows the reverse-camera label with "Yes", one citing `fuel` shows the fuel label with the localized fuel name, and one citing `list_price_nis` shows its label with the number; each keeps its registry line.
13. **AC-13** CL-3: a fact citation with an unknown fact name, and a `document` citation, render exactly as before.
14. **AC-14** Migration 0019 upgrades and downgrades cleanly with questions present, and the OpenAPI check passes.

After deploy the Architect removes the test questions on the live Audi as its seller, edits one reply, and reads one registry-cited answer on the page.

## 6. Out of scope

- Editing a question's text, or the assistant's answer.
- Restoring a removed question, and any admin view of removed ones.
- A stored answer that quoted a seller reply which is later edited or removed: its sentence and quote stay as stored.
- Naming the source of a fact citation on the awaiting-reply page, which loads no listing facts.
- Notifying the asker that their question was removed or its reply edited.

## 7. Open decisions, left to the Builder

- Where the Remove and Edit controls sit on the card, following the design tokens in `docs/design/` and the existing button and dialog components.
- Whether the edit reuses `ReplyForm` with an initial value or a small sibling component.
- How the web learns who the signed-in user is for QM-10, following how `canReply` is derived today.
