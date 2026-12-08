# 031: A question the sources answer in part keeps its answered part

## 1. Goal and incident

When a buyer's question has a part the sources answer and a part they do not, the buyer gets the cited part at once and the seller is asked about the rest. Implements Q-2 to Q-5 of `docs/requirements.md` and the AI section of `docs/spec.md`. Decided by Tomer on 8 Dec.

Found live on 8 Dec: "What rear tyre size is on the vehicle licence, and until when is the licence valid?" came back `not_provided` and went to the seller. The tyre size alone is answered with a citation to the licence; the validity date is not among the licence's read fields.

Cause: `answer_of_run` in `services/agent/src/agent/assistant.py` returns `not_provided` as soon as `ask_seller` was called, and the prompt says `ask_seller` "ends your work", so the model has no way to hand over sentences it can already cite.

```mermaid
flowchart LR
    Q[question] --> M[assistant]
    M -->|all cited| A[answered]
    M -->|nothing cited| N[not_provided] --> S[seller notified]
    M -->|some cited, some missing| P[partly_answered:<br/>cited sentences shown] --> S
    S -->|reply| R[answered_by_seller:<br/>cited sentences kept + seller's statement]
```

## 2. FR

- **PA-1, Q-2, Q-3.** The assistant can end a run with cited sentences for what the sources answer and a request to the seller for what they do not. The sentences go through the same quote check as any answer (Q-3). At least one sentence must survive it for the outcome to be `partly_answered`; with none left the outcome is `not_provided`, as today.
- **PA-2.** The run also returns, in the question's language, one short sentence saying what is still unanswered ("The licence's validity date is not in the documents."). It carries no fact and no citation, is at most 200 characters, and is shown as the assistant's note, not as an answer sentence. When the model gives none, or it is too long, the outcome stands and the note is absent.
- **PA-3, Q-4.** `partly_answered` forwards the question to the seller exactly as `not_provided` does: same event, same notification, same suggested document type rule (a type outside 006's list becomes null).
- **PA-4, Q-5, Q-9.** The seller can reply to a `partly_answered` question. The question becomes `answered_by_seller`, keeps its cited sentences, and shows both: the assistant's cited part and the seller's reply labelled as the seller's statement. The reply is used for later questions as today (Q-9).
- **PA-5.** A `partly_answered` question appears in the seller's awaiting-reply list and counts wherever `not_provided` questions awaiting a reply are counted.
- **PA-6, web.** On the listing, a `partly_answered` question shows its sentences with citations as an answered one does, then the note of PA-2, then the same "passed to the seller" line a `not_provided` question shows. Hebrew and English.
- **PA-7.** `answered`, `not_provided` and `declined` behave as before for questions that are fully answered, not answered at all, or out of scope. The prompt keeps every existing rule; it changes only where it describes `ask_seller` and the new way to end a run.

## 3. NFR

- No extra model call and no higher output cap: the partial answer ends the same run.
- **NF-24.** The note of PA-2 is model text shown to buyers: it passes the same personal-details handling as answer sentences, and a note that contains a digit sequence of 5 or more characters is dropped (it must not carry a plate, a VIN fragment or a phone number).
- Existing questions keep their status; the migration, if one is needed for a status check constraint, changes no row.

## 4. Interfaces

- agent-service `POST /internal/v1/answers` response: `outcome` gains `partly_answered`; new nullable `unanswered_note`. `sentences` may be non-empty for `partly_answered`; `suggested_document_type` may be set for it.
- listing-service `QuestionOut`: `status` gains `partly_answered`; new nullable `unanswered_note`. Allowed moves: `pending → partly_answered → answered_by_seller`.
- Regenerate `contracts/openapi/agent.json` and `contracts/openapi/listing.json`. No new endpoint or event type.

## 5. Acceptance criteria

1. **AC-1** Bedrock mocked to end a run with one sentence citing a returned source plus a seller request: the agent returns `partly_answered` with that sentence, the note and the suggested document type.
2. **AC-2** The same run with a quote that is not in the source: `not_provided`, no sentences.
3. **AC-3** A note over 200 characters, or with a 5-digit run, is dropped and the outcome stays `partly_answered`.
4. **AC-4** listing-service stores `partly_answered` with sentences and note, writes one `question.forwarded` event, and the seller gets one notification.
5. **AC-5** The question is in the seller's awaiting-reply list; after the reply it is `answered_by_seller`, the sentences are still there, the buyer is notified, and the reply is in the answer context of a later question.
6. **AC-6** Browser tests in Hebrew and English: a `partly_answered` question shows the cited sentence with its source, the note, and the passed-to-seller line; after the seller's reply it shows the cited sentence and the seller's statement.
7. **AC-7** The existing answer, question and notification tests pass unchanged, except where they enumerate statuses.

After deploy the Architect asks the two-part tyre and validity question on the live Audi: pass is the tyre size cited to the licence, a note about the validity date, and one seller notification.

## 6. Out of scope

- Splitting one question into several stored questions.
- Reading more fields from the vehicle licence, or chunking it.
- Follow-up turns (Q-10).

## 7. Open decisions, left to the Builder

- How the model hands over the sentences: extra arguments on `ask_seller`, or a `partly_answered` outcome in the final answer schema. Pick the one that keeps the graph simplest.
- The wording of the prompt change and of the two UI strings, following the existing tone.
