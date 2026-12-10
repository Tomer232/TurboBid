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

## 8. Amendment, 9 Dec: `ask_seller` no longer ends the run

**Incident.** On the live 2018 Kia Niro, release 1c941b3, four of four two-part questions with one answerable half were stored as `not_provided`, with no sentence kept:

| Question | Answerable half | Stored |
|---|---|---|
| "האם הרכב הזה היברידי, והאם הוא נטען?" (three times) | hybrid: the `drive_technology` fact | `not_provided` |
| "Is this car a hybrid, and how many keys come with it?" | the same | `not_provided` |

"Is this car a hybrid?" alone is answered and cited, in both languages.

**Cause**, read in the Langfuse traces (`cced31c3`, `fab3c4`, `4907e0`, `cc2cbe`): every run goes the same way.

```mermaid
flowchart LR
    Q[two-part question] --> F[get_facts<br/>has the first half]
    F --> S[search_chunks for the second half<br/>finds nothing]
    S --> A[ask_seller]
    A -->|done = true, asked_seller = true| N[not_provided<br/>the cited half is never written]
    S -.->|what the prompt asks for| P[final answer: partly_answered]
```

The prompt already says not to call `ask_seller` when part is answerable. After an empty search the model calls it anyway, and `tool_step` in `services/agent/src/agent/assistant.py` ends the run the moment it sees the call, so `answer_of_run` returns `not_provided` before the model can write a sentence. PA-2 gave the model a second way to end, but left the first one able to cut it off.

**Change.**

- **PA-8.** `ask_seller` stays a tool (Q-15) with the same input, and no longer ends the run. Its call is recorded and traced as today, and it returns a tool result that tells the model the unanswered part will be passed to the seller and that it must now give its final answer: `partly_answered` with cited sentences when the sources returned so far answer any part of the question, `not_provided` when they answer none.
- **PA-9.** The run then ends only through the final answer, and `answer_of_run` reads that answer in every case. After an `ask_seller` call:
  - a final `partly_answered` or `not_provided` is stored as it is;
  - when the final answer names no document type, the one given to `ask_seller` is used;
  - a final answer that does not fit the schema, or that keeps no sentence after the quote check, gives `not_provided` with the `ask_seller` document type, as today;
  - a final `answer` (the model changed its mind and answered everything) is stored as `answered`; nothing is forwarded.
- **PA-10.** The step cap (NF-18, 5 model steps) is unchanged and counts the step after `ask_seller`. If the cap is reached, the forced final call behaves as today.
- **PA-11.** The prompt and the tool description say what `ask_seller` now does: it reports that something is unanswered, and the final answer still follows. No other prompt rule changes.

**NFR.** One extra model call on a question that ends through `ask_seller`. NF-13 (8 s, p95) still holds; live answers take 3 to 5 s today. No new dependency, tool or model. NF-25 is unchanged: the tool result is fixed text from the code, not listing data.

**Interfaces.** None change. The answers route, its outcomes and the trace shape (008 QB-12: `ask_seller` is a `tool` observation) stay as they are. Spec 008's tool table changes one cell: `ask_seller` "reports that the sources leave something unanswered; the final answer follows".

**Acceptance criteria.**

1. **AC-10** Script: `get_facts`, then `ask_seller(document_type="vehicle_licence")`, then a final `partly_answered` with one sentence citing a returned fact and a note. Result `partly_answered`, the sentence kept, the note kept, `suggested_document_type: vehicle_licence`.
2. **AC-11** Script: `ask_seller(document_type="claims_report")`, then a final `not_provided` with no document type. Result `not_provided` with `suggested_document_type: claims_report` (008 AC-17 still holds, now through the final answer).
3. **AC-12** Script: `ask_seller`, then a final answer that does not fit the schema. Result `not_provided` with the `ask_seller` document type.
4. **AC-13** Script: `ask_seller`, then a final `partly_answered` whose only sentence fails the quote check. Result `not_provided`.
5. **AC-14** The model request that follows an `ask_seller` call carries its tool result, and the run makes exactly one more model call. The trace has one `ask_seller` tool observation.
6. **AC-15** Every existing assistant test passes with at most its script extended by the final answer after `ask_seller`.

After deploy the Architect repeats the two questions of the incident table on the live Niro, each twice. Pass: `partly_answered` every time, with the hybrid sentence cited to the registry, a note about the other half, and the question forwarded to the seller.

**Out of scope.** Telling the model that `hybrid` means "not plug-in" (the value set of an enum fact is not shown to it; added later as spec 036 HD-9); removing `ask_seller`; the eval runner's handling of `partly_answered`.
