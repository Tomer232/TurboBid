# 057: Translate is instant, from a stored translation

## 1. Goal

Pressing Translate under a question or a seller's reply switches the text at once, with no request. Each text is translated once, when it is written, and the translation is stored and sent with the question ([ADR 012](../adr/012-stored-translations.md)). This amends spec 040b (TR-1, TR-2, TR-3) and implements `docs/spec.md` sections 3 (step 5, questions on a listing) and 8. Requirements: I-12, Q-4, Q-5.

Today, seen by Tomer on the deployed site on 13 Dec 2026: about 2 seconds per press, because each press is a live model call and nothing is kept.

```mermaid
flowchart LR
    subgraph WRITE[When the text is written]
        Q[ask a question] --> E
        R[reply, or edit a reply] --> E
        E[outbox event<br/>question.text_written] --> K[worker]
        K -->|POST internal translate-and-store| L[listing-service]
        L -->|POST /internal/v1/translations| A[agent-service]
        L --> DB[(questions)]
    end
    subgraph READ[When it is read]
        DB --> P[question payload<br/>text + translation]
        P --> T[Translate: switch in place,<br/>no request]
        P -.->|translation is null| F[press-time route,<br/>which now stores its result]
    end
```

## 2. Functional requirements

- **ST-1 What is translated.** Two texts per question: the question's `text` and its `seller_reply`. Each is translated into the other site language: a Hebrew text into English and an English one into Hebrew. A text's language is decided by `question_language` (QA-5). The assistant's sentences and `unanswered_note` are not translated here.
- **ST-2 When.** Every write of one of the two texts queues its translation: asking a question, a seller's first reply, an edit of the reply. The queueing is an outbox event written in the same transaction as the text, so a stored text always has its event. Private auction answers (spec 054) store no question and queue nothing.
- **ST-3 Out of the request.** The model call never runs inside the request that writes the text. Asking, replying and editing take no longer than today.
- **ST-4 The worker.** A worker handler for the event asks listing-service to translate and store one part of one question. Listing-service reads the text, calls agent-service's existing `POST /internal/v1/translations`, and stores the result. Running it twice is harmless: a part that already holds a translation of its current text is skipped with no model call.
- **ST-5 Never a stale translation.** An edit of the reply clears the reply's stored translation in the same transaction. A translation is stored only if the text it was made from is still the stored text; otherwise it is dropped, and the newer write's own event produces the right one.
- **ST-6 The payload.** Every question payload (`QuestionOut`, and so `QuestionPage` and `AwaitingReplyOut`) gains `text_translation`, `seller_reply_language` and `seller_reply_translation`. A translation is null until it is stored. `seller_reply_language` is null when there is no reply.
- **ST-7 The button (amends TR-1).** Under a text, Translate is shown when the text's language differs from the site language, to everyone, signed in or not (Tomer, 13 Dec). A reply in the site language shows no button; until now every reply showed it.
- **ST-8 The press (amends TR-2).** With a translation in the payload, pressing switches the text in place and sends no request; "Show original" switches back. With none, the press calls `POST /api/v1/questions/{id}/translation`, with today's pending and error states.
- **ST-9 The press-time route (amends TR-3).** Its request and response stay. It no longer requires sign-in: a signed-out caller may translate a question shown on a public listing, and nothing else. A signed-in caller keeps today's visibility rule (a public question, their own question, or any question on a listing they sell). It returns the stored translation when there is one, with no model call. Otherwise it translates as today and stores the result under ST-5's rule, so one text costs at most one model call whoever presses. `target` equal to the text's own language returns the text itself, with no model call.
- **ST-10 Removed questions.** A removed question (spec 033) is not translated: the handler and the backfill skip it.
- **ST-11 Backfill.** One command in listing-service queues ST-2's event for every stored text that has no translation. `--dry-run` prints how many texts it would queue and queues nothing. It is safe to run twice (ST-4). Running it on the instance is a batch of Bedrock calls: only on Tomer's yes, with the dry-run count as the estimate.

## 3. Non-functional requirements

- **Latency.** A press with a stored translation makes zero network requests. A translation is stored within 10 seconds of its text being written, at the 95th percentile, with agent-service healthy.
- **Cost.** At most one model call per written text, and none per press once stored. The call is 040b's: Claude Haiku 5.5, at most 1,000 output tokens.
- **Failure.** A failed translation never fails or delays the write. The handler raises on a model or service failure, so the message is redelivered under the worker's existing rules (W-3). A text whose translation is still missing shows the original and falls back to ST-8's press-time call.
- **Security.** The internal route is reachable only as the other internal routes are. The public payload carries translations only of text that the same payload already shows. The press-time route still takes no text from the caller, and a signed-out caller reaches only public questions; because the result is stored, anonymous presses cannot multiply model calls. No text travels in the event, only ids.
- **Tracing.** Unchanged from TR-5: one `translation` trace per model call.

## 4. Interfaces

**Table `listing.questions`**, one additive migration:

| Column | Type | Holds |
|---|---|---|
| `text_translation` | text, null | `text` in the other site language |
| `seller_reply_translation` | text, null | `seller_reply` in the other site language |

**Outbox event** `question.text_written`:

```json
{"question_id": "uuid", "part": "question | reply"}
```

**Internal route**, listing-service, called by the worker:

```
POST /internal/v1/questions/{question_id}/translations/{part}     part: question | reply
204  stored, or already stored, or nothing to translate (removed question, no reply)
404  question_not_found
503  model_unavailable        the worker retries
```

**`QuestionOut`**, three new fields:

```
text_translation: str | None
seller_reply_language: "he" | "en" | None
seller_reply_translation: str | None
```

`POST /api/v1/questions/{id}/translation` keeps its request and response. `contracts/openapi/listing.json` is regenerated in the same PR, and the web's API types and mock API follow it.

## 5. Acceptance criteria

1. **ST-AC-1** (ST-2, ST-3) Asking a question, replying and editing a reply each write one `question.text_written` event with the right `part`, in the same transaction as the text, and make no translation call in the request. A private auction answer writes none.
2. **ST-AC-2** (ST-1, ST-4) The internal route on a Hebrew question calls the agent client once with the stored text and target `en`, and stores the result in `text_translation`; on an English reply, target `he` into `seller_reply_translation`. A second call for the same part makes no agent call and returns `204`.
3. **ST-AC-3** (ST-5) Editing a reply sets `seller_reply_translation` to null. A translation that returns after the reply was edited again is not stored.
4. **ST-AC-4** (ST-4, failure) With the agent client failing, the internal route returns `503` and stores nothing; the worker handler raises, so the message is redelivered. The write that queued it had already returned normally.
5. **ST-AC-5** (ST-6) The listing's question list, the awaiting-replies list and the ask response carry the three fields: null before the translation is stored, filled after. `seller_reply_language` follows QA-5's rule.
6. **ST-AC-6** (ST-9) The press-time route with a stored translation returns it with no agent call. With none, it calls the agent once and the next call makes none. `target` equal to the text's language returns the text with no agent call. Signed out: `200` on a question shown on a public listing, `404 question_not_found` on any other. Signed in, the `404` cases are unchanged (TR-AC-1). The route no longer returns `401`.
7. **ST-AC-7** (ST-7, ST-8) On `/en`, a Hebrew question with a translation in the payload: pressing Translate shows the translation and the mock API records no request; "Show original" restores the text. The same holds signed out. A Hebrew reply behaves the same; an English reply shows no button.
8. **ST-AC-8** (ST-7, ST-8) A text with a null translation shows the button signed in and signed out. The press sends one request and shows the result; a failing request shows the error and keeps the original (TR-AC-4).
9. **ST-AC-9** (ST-10, ST-11) The backfill with `--dry-run` prints the count and writes no event. Without it, it writes one event per text that lacks a translation, none for a removed question, and none on a second run after the translations are stored.
10. **ST-AC-10** The OpenAPI contract check and the ui catalogue key-parity check pass.

### Preserve the 061C edge regression in ST-AC-7 and ST-AC-8

Keep the actual edge and neighbor checks for Translate and Show original in `web/e2e/primitives.spec.ts` as translation storage changes. The Hebrew action at the start edge of the question card needs its own 44 px width because the card clips overflow. At 390 and desktop, use text in the opposite language for each locale. Exercise both a stored translation with zero requests and the null fallback with one request. Preserve the signed-out public case and the private visibility rules. Verify the edge click changes only the intended text.

## 6. Out of scope

- Translating the assistant's sentences, `unanswered_note`, notifications or listing text.
- Any change to the translation prompt, the model or agent-service's route.
- The other waits found in the 13 Dec scan: listing text generated early, photo preloading, account pages, streaming answers. Each gets its own spec or brief.
- Running the backfill on the instance (ST-11): a separate step on Tomer's yes.

## 7. Open decisions, left to the Builder

- The migration's number and the names of the handler, the internal route's function and the backfill command.
- Where the web keeps the on-demand result for a null translation (today's component state is enough).
- Whether the worker handler extends the message's visibility while the model call runs, following the existing handlers.
