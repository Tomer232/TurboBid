# 056: the seller's view of a forwarded question

**Integration rule.** Apply SV-2 and AC-3 to the buyer-safe result of 059D. Use its seller-only suggestion and render the document sentence once. No seller suggestion in guest, buyer or translated output. See [ADR 015](../adr/015-demo-contracts.md).

## 1. Goal

When the listing's seller looks at a question the assistant could not answer, the fixed status line speaks to them, in their page's language. This amends spec 010 (Q-4.a, AC-31), spec 031 (PA-6) and spec 034 (PP-10) for one viewer, the listing's seller; they stay as written for everyone else. It implements `docs/spec.md` section 8 (questions). Requirements: Q-4, Q-5, W-4, I-6. Decisions are Tomer's, 13 Dec 2026.

What was seen, 13 Dec 2026, Hebrew page, the seller's awaiting-reply list, an English question:

```mermaid
flowchart TB
    Q["question bubble, English<br/>(the asker's words) ✔"]
    L["'This listing's documents do not answer this.<br/>The question was sent to the seller.' ✘"]
    B["reply box: התשובה שלך"]
    Q --> L --> B
    L -.->|"expected"| E["'המסמכים של המודעה לא עונים על השאלה הזו,<br/>ולכן היא הועברה אליך.'"]
```

Three things are wrong with the line for this reader:

- **Audience.** It tells the seller, in the third person, that the question went to the seller.
- **Language.** It follows the question's language, so an English question puts an English system line on a Hebrew screen.
- **It reads as content.** Sitting between the quoted question and the reply box, in the question's language, it looks like a suggested answer. Tomer read it as text that belonged in the reply box.

**Cause.** Spec 008 QA-5 and spec 010 Q-4.a render fixed outcomes "in the question's language, not the page's". That rule serves the asker (Q-14, I-10) and never considered the seller as a reader. In the web app `SellerLineText` (`web/src/components/questions/NotProvided.tsx`) has one wording per line, taken from the `question_language.*` catalogue inside `InQuestionLanguage`, and `QuestionItem` and `UnansweredNote` render it the same way for every viewer.

The line does not move into the reply box: the box holds the seller's own words, published to buyers as the seller's unverified statement (QA-8).

## 2. Functional requirements

All in the web app.

- **SV-1 (amends Q-4.a, PA-6, PP-10)** When the viewer is the listing's seller, the three fixed lines use the seller wording of section 4, from the catalogue of the page's locale. They are not taken from `question_language.*` and not wrapped in `InQuestionLanguage`.
- **SV-2** Every other viewer (the asker, other buyers, a signed-out visitor) sees exactly what they see today, in the question's language.
- **SV-3** The sentence naming the document that would answer follows the same rule: for the seller it is in the page's locale, with the document type's name from the page's catalogue. It names the document only; it does not tell the seller to upload it. As today, it is absent when `suggested_document_type` is null or `other`.
- **SV-4** The question's text, the assistant's cited sentences and the assistant's unanswered note keep their own language for the seller too. Only the fixed lines change.
- **SV-5 (W-4)** SV-1 holds wherever the seller sees these questions: the listing page and the awaiting-reply list under `/me/listings`.

## 3. NFR

- No extra request and no layout shift: the wording is chosen from what the page already knows.
- No API, contract, event, table or dependency change.
- Both locales are covered for the seller: a Hebrew page and an English page.

## 4. Interfaces

New sentences in `web/messages/ui/he.json` and `en.json`, outside `question_language.*`:

| Line | Shown when | Hebrew | English |
|---|---|---|---|
| Whole question forwarded | `not_provided` | המסמכים של המודעה לא עונים על השאלה הזו, ולכן היא הועברה אליך. | This listing's documents do not answer this question, so it was passed to you. |
| Rest forwarded | `partly_answered` | החלק שלא נענה הועבר אליך. | The part not answered was passed to you. |
| Published as it is | `accepted_by_seller` | לא הוספת תשובה לחלק הזה. | You did not add an answer to this part. |
| Document known | `suggested_document_type` set and not `other` | מסמך שיענה עליה: {type}. | A document that would answer it: {type}. |

`NotProvided` and `UnansweredNote` learn whether the viewer is the listing's seller.

## 5. Acceptance criteria

1. **AC-1 (SV-1)** Hebrew page, the seller, an English `not_provided` question: the line is the Hebrew seller wording, and the question bubble is still the English text.
2. **AC-2 (SV-1)** English page, the seller, a Hebrew `not_provided` question: the line is the English seller wording.
3. **AC-3 (SV-2)** The same questions seen by a non-seller show today's text in the question's language. The existing assertions in `Questions.test.tsx` and `e2e/questions.spec.ts` for the buyer pass unchanged.
4. **AC-4 (SV-1, SV-4)** The seller, a `partly_answered` question: "passed to you" in the page's locale; the assistant's note is still in the question's language.
5. **AC-5 (SV-1)** The seller, an `accepted_by_seller` question: "You did not add an answer to this part" in the page's locale.
6. **AC-6 (SV-3)** The seller, `suggested_document_type: claims_report`: the document sentence is in the page's locale with the type's name from the page's catalogue. With `other` or null there is no document sentence.
7. **AC-7 (SV-5)** The awaiting-reply list under `/me/listings` shows the seller wording.

## 6. Out of scope

- Prefilling the reply box.
- The buyer's wording, and the conversation view (`TurnReply.tsx`, `AnswerCard.tsx`), which only buyers see.
- Why a given question ended `not_provided` (ADR 010 sends questions about the insurance itself to the seller).
- Restyling the notice, and any prompt to upload the named document.

## 7. Open decisions for the Builder

- How the seller flag reaches the two components, and the names of the new catalogue keys.
