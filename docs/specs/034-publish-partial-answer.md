# 034: The seller publishes a partial answer as it is

## 1. Goal

A seller who finds the assistant's cited part of a two-part question sufficient closes the question with one button, without typing a reply. On both pages the answered part and the unanswered part of such a question are told apart at a glance. Implements `docs/spec.md` AI section; adds Q-23 to `docs/requirements.md`; amends spec 031 PA-4 to PA-6.

Decided by Tomer on 9 Dec, after trying it on the live Audi: on "What rear tyre size is on the vehicle licence, and until when is the licence valid?" the tyre size was answered and cited, the reply box refused an empty reply, and there was no way to say "this is enough".

```mermaid
flowchart LR
    P[partly_answered:<br/>cited part + note] -->|seller types a reply, 031 PA-4| R[answered_by_seller]
    P -->|Publish as is, Q-23| A[accepted_by_seller:<br/>cited part + note +<br/>'the seller added nothing']
    P --- W[(seller's waiting list)]
    A -.->|leaves| W
    R -.->|leaves| W
```

## 2. FR

### Publish as is

- **Q-23, PP-1.** The listing's seller closes a `partly_answered` question without a reply. The question becomes `accepted_by_seller`. It keeps its cited sentences, its `unanswered_note` and its `suggested_document_type`; it gets no `seller_reply`.
- **PP-2.** Only a `partly_answered` question can be published as is. A `not_provided` question has nothing to publish: `409 question_not_partly_answered`. Any other status is the same `409`. Anyone but the listing's seller gets `403 not_owner`.
- **PP-3.** An `accepted_by_seller` question is public (it is in the public list and its `total`), is not in the seller's awaiting-reply list, and is counted nowhere as waiting for a reply. It takes no reply and no second "publish as is": `409 question_not_awaiting_reply` from the reply route, `409 question_not_partly_answered` from this one. The status is final.
- **PP-4.** No seller statement is created: the assistant's later answers (Q-9) read nothing new from an accepted question.
- **PP-5.** No notification and no event is sent. The asker already has the cited part.
- **PP-6.** The listing rule is the one the reply route applies today; this spec does not add or remove a check on the listing's status.
- **PP-7.** Spec 033 keeps working on the new status: the seller or the asker can remove an `accepted_by_seller` question (it is a public status); Edit reply does not apply to it (`409 question_not_answered_by_seller`, as for any question without a seller reply).

### The page

- **PP-8.** Wherever the seller sees the reply box of a `partly_answered` question (the listing page and the awaiting-reply page), a second button, **Publish as is**, sits beside "Publish reply". It needs no text and ignores whatever is typed in the box. The reply box stays empty and optional: typing a reply and publishing it works as before (031 PA-4). A `not_provided` question does not get the button.
- **PP-9.** After it succeeds, without a page reload: on the awaiting-reply page the card leaves the list; on the listing page the card shows its `accepted_by_seller` form and the reply box is gone.
- **PP-10.** An `accepted_by_seller` question shows, to everyone: the cited sentences with their sources, the assistant's note, and in place of the "sent to the seller" line a line saying the seller did not add an answer, in the question's language as the other lines are. The suggested document line stays when there is one.
- **PP-11, the answered part.** On a question that has both parts (`partly_answered`, `accepted_by_seller`, and `answered_by_seller` with cited sentences), the cited sentences and their sources sit on the verified tint (`verified-tint`, the design's green), on both pages. A fully `answered` question does not change.
- **PP-12, the unanswered part.** On `partly_answered` and `accepted_by_seller`, the assistant's note and the line under it (sent to the seller, or the seller added nothing) sit together in one block on the light grey surface (`surface-2`), on both pages. A `not_provided` question does not change.
- **PP-13.** Colours come from the existing design tokens, never a raw colour, and hold in the dark theme. Colour is not the only cue: the "Assistant's note" label and the existing source lines stay. Every new string exists in Hebrew and English and the layout works in RTL. A failed call shows the problem message in the existing way.

### Not changed

- **PP-14.** The assistant is not changed. Spec 031 PA-1 already covers a question with any number of parts in any order: every part the sources answer becomes a cited sentence, and the note names what is left. This spec adds no model call and no prompt change.

## 3. NFR

- **Security.** The endpoint needs a session; the owner check runs on the server; no user id is taken from the request.
- The endpoint answers in under 300 ms at p95 on the instance; no model call, no new dependency or AWS service.
- The migration changes no row. Its downgrade fails while an `accepted_by_seller` question exists, as 0017's does for `partly_answered`.

## 4. Interfaces

Listing migration, the next free revision after the head on `main` (0019 on 9 Dec): the `questions.status` check constraint gains `accepted_by_seller`.

| Call | Success | Errors |
|---|---|---|
| `POST /api/v1/questions/{question_id}/accept`, no body | `200 QuestionOut` | `401 not_authenticated`, `403 not_owner`, `404 question_not_found`, `409 question_not_partly_answered` |

`QuestionOut.status` gains `accepted_by_seller`. Allowed moves become `pending → partly_answered → answered_by_seller` or `→ accepted_by_seller`. Regenerate `contracts/openapi/listing.json`.

The proxy must route the call; extend the deploy-files proxy test that spec 033 added for question writes.

No change to agent-service, the worker or the event types. Check whether `eval/` or any other reader enumerates question statuses and add the new one where it does.

## 5. Acceptance criteria

1. **AC-1** The seller accepts a `partly_answered` question: `200`, status `accepted_by_seller`, sentences, note and suggested document type unchanged, `seller_reply` null.
2. **AC-2** The asker and a third signed-in user get `403 not_owner`; a signed-out caller `401`.
3. **AC-3** Accepting a `not_provided`, an `answered`, an `answered_by_seller` or an already accepted question is `409 question_not_partly_answered`; a removed question is `404`.
4. **AC-4** After accepting: the question is in the public list and counted in `total`, absent from the seller's awaiting-reply list, and a reply to it is `409 question_not_awaiting_reply`.
5. **AC-5** No outbox event and no notification is written by accepting, and the seller statements of the next answer request (Q-9) do not include the question.
6. **AC-6** The seller removes an `accepted_by_seller` question (`204`); editing its reply is `409 question_not_answered_by_seller`.
7. **AC-7** The migration upgrades and downgrades cleanly with questions present, refuses the downgrade while an accepted question exists, and the OpenAPI check passes.
8. **AC-8** Browser, Hebrew and English, as the seller on the listing page: a `partly_answered` question shows "Publish as is" beside "Publish reply"; pressing it with an empty box shows the accepted form (cited part, note, "the seller did not add an answer") and no reply box, without a reload. A `not_provided` question has no such button.
9. **AC-9** Browser: on the awaiting-reply page "Publish as is" removes the card from the list; with the last card gone the page says nothing is waiting.
10. **AC-10** Browser, both languages, signed out: an `accepted_by_seller` question shows the cited sentences, the note and the "seller did not add an answer" line; no control.
11. **AC-11** PP-11, PP-12: on `partly_answered` and `accepted_by_seller` the cited block carries the verified tint and the note block the `surface-2` background; an `answered_by_seller` question with sentences has the tinted cited block; `answered` and `not_provided` questions render exactly as before.
12. **AC-12** Typing a reply and pressing "Publish reply" on a `partly_answered` question still gives `answered_by_seller` (031 AC-5 and AC-6 pass unchanged except where they enumerate statuses).

After deploy Tomer, as the Audi's seller, publishes the two-part tyre and validity question as is, and the Architect reads the public page in both languages.

## 6. Out of scope

- Prefilling the reply box with the assistant's text, or publishing the assistant's text as a seller statement (Tomer, 9 Dec: a separate button instead).
- Reopening an accepted question, or replying to it later.
- A "nothing to add" action on a `not_provided` question.
- Telling the asker that the seller published as is.
- Colouring a fully `answered` or a `not_provided` question.
- Any change to what the assistant answers or to its prompt.

## 7. Open decisions, left to the Builder

- The exact Hebrew and English wording of the button, its pending label and the "seller did not add an answer" line, following the existing tone; list them in the PR for the Architect to check.
- Whether the two blocks are styled in the existing components (`Answer`, `UnansweredNote`, `NotProvided`) or through a small wrapper, whichever keeps the fully answered and not provided cards untouched.
- How "Publish as is" shares the pending state and the problem message with the reply form.
