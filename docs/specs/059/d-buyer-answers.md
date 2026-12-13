# 059D · Buyer questions stay about the vehicle

Read the [queue and shared delivery rules](../059-home-and-selling.md) and [ADR 013](../../adr/013-chat-first-selling.md) before starting. They are part of this assignment.

## Goal and baseline

Request 5. Course §§3, 5, 8, 9. Q-1–9/13/14, D-17, U-4, N-3/4, I-10/12, NF-3/13/18/25/26. Read 008, 031, 043, 047, 049, 054 and the current seller-view and stored translation work. Inspect `services/agent/src/agent/prompts/assistant.md`, `assistant.py`, listing `questions.py`, `answer_context.py`, `buyer_guard.py` and web `questions/NotProvided.tsx`, `UnansweredNote.tsx`, `AnswerCard.tsx`, `QuestionItem.tsx`, `conversation/TurnReply.tsx`. The UI adds a suggested document on unknown and partial answers. Separate owner actions already exist.

## Requirements and interfaces

- **BA-1** On a buyer question answer the specific car fact first. Keep citations, source attribution, dates, genuine coverage gaps and partial answers. Do not advise the buyer to ask for documents, improve a seller badge or raise a score. For a direct question about a badge explain only what the evidence establishes. Accident or repair answers retain relevant coverage limits. A missing record never becomes a claim that an event did not happen.
- **BA-2** Hide upload coaching consistently in the immediate card, transcript, public Q&A, translated display, partial-answer note and restored history. Adjust the agent prompt for generated prose and the shared buyer rendering for existing typed suggestions. Preserve original inputs and valid citations. Do not use a blanket word filter that removes factual mentions of a service record. Do not silently edit seller-authored replies.
- **BA-3** Unknown private answer “This listing doesn't say.” / “אין מידע במודעה.” Show **Ask the seller** only for eligible questions where supported. For a real forwarded question show “Sent to the seller” / “נשלח למוכר” only after acknowledgement. Never promise a message for an unsupported, offline, declined or private-only question. Keep Demo D's explicit confirmation rule. Do not enable new anonymous writes in this task.
- **BA-4** Keep structured `suggested_document_type` for the existing private seller workflow. Buyer UI must ignore legacy values. Do not lose seller notifications or the ability to answer and add evidence privately. Separate any public/server projection from private metadata before exposing new action text. No schema removal, new tool, new model or unrelated seller-inbox redesign. Coordinate with 057 so translation does not reintroduce generated coaching.

## Acceptance

1. **D1** Ask a supported service question. Expect the date, citation and relevant car details without a score lecture. Ask about an undocumented gearbox replacement. Expect uncertainty with only the action appropriate to the current mode.
2. **D2** In both languages test partial history, confirmed seller statement, coverage gap, an explicit badge question, declined insurance detail, unrelated request and a live price. Verify valid quotes, no hidden sources, no advice and no unsupported “accident-free” guarantee.
3. **D3** Inject an older structured document suggestion into each buyer renderer. Check compact, expanded, translated and reopened states. Zero generated “upload to improve” or suggested document addenda. The owner's private evidence action remains usable.
4. **D4** Verify failed, pending, declined and guest reads create no false sent state. Replay a successful authenticated relay. At most one eligible public question, one seller notification and one answer notification. Verify seller reply and later evidence remain accessible.
5. **D5** Run existing question, buyer guard, scope, 031 partial, 054 auction and translation suites with stubs. Add paired HE/EN cases to Demo E's regression list. Record any difference in evaluation coverage. Do not relax the expected accuracy or judge.

## Bounds and decisions

No extra request or generation. Preserve p95 answer target ≤8 s, existing token/step caps and masked telemetry. Keep unknown distinct from timeout and 429. Builder owns prompt wording and component factoring. No disclosure scoring change, no removal of material buyer warnings, no paid evaluation.
