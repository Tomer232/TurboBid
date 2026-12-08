# ADR 006: sell in chat. The model fills typed values; the seller's click writes

Status: accepted, 8 Dec 2026 (Tomer asked for the feature and its depth; the mechanism is the Architect's)

## Context

On 8 Dec Tomer typed "sell my car" and a new plate into the home chat bar and got the one live listing back. The bar only runs "find me a car" (spec 015), and the assistant's tools are buyer-side (Q-15). Selling exists only as the form (spec 021).

Tomer wants to sell from the chat: say so, give the plate by typing it or by a photo of the plate or the vehicle licence, answer the chat's questions, confirm, and have a draft. He also set two rules the same day: a seller sells at most 3 cars at once, and a car the seller already has listed is recognised in the chat and continued, never listed a second time.

This goes past the spec staff approved on 2 Dec: a fourth AI job, a model call that sees a photo outside the document checks, and a chat that ends in a write. The implementation deadline is 12 Dec and the demo on 13 Dec must not fail.

## Options

1. **Hand off.** The chat reads the plate, shows the registry car and links to the sell form with the plate filled in. No conversation, nothing new to defend. Tomer chose more than this.
2. **An agent with a write tool.** A LangGraph loop like the assistant's (008), with `lookup_plate`, `read_plate_photo` and `create_draft` tools; the model decides when to call each. The model then holds a write, so a prompt injection in a message or in a photo's text is one tool call away from creating a listing; server-side conversation state is needed; Sonnet 5.5 rejects a forced `tool_choice` (006b BR-1), so the order of steps cannot be pinned; and a multi-step loop is the slowest and least repeatable shape for a live demo.
3. **Typed values in, code in charge.** Each message is one structured-output call that can only return typed values: plate, mileage, starting price, reserve, duration, and which of the seller's own cars is meant. Code validates each value with the form's rules, decides what is still missing and what the chat asks next. The browser carries the draft between messages. The draft is created by the existing `POST /listings`, and an existing draft changed by the existing `PATCH`, only when the seller presses the button on the summary.

## Decision

Option 3. It is the shape spec 015 already uses (the model fills a typed set, code does the rest), and it gives the conversation Tomer asked for with no new write surface at all.

- Routing: the find-filters call that the home bar already makes also returns `intent`, `find` or `sell`. No extra model call to route.
- The plate photo is one vision call that returns a plate or nothing. The photo is not stored.
- The chat's own lines are UI text from the catalogues, in the page's language. The model writes none of them.
- The 3-car limit and "one open listing per car per seller" are rules of listing-service, enforced on the create and submit routes, so the form and the chat cannot disagree.

## Consequences

- "An agent that talks for the seller" and "MCP tools that write" stay out of scope, unchanged: nothing here answers a buyer for the seller, and the model has no tool that writes.
- No server-side conversation. A reload of the page loses the chat; whatever was confirmed is a draft and is not lost.
- A value the model reads wrongly costs one more message, not a wrong listing: every value is shown on the summary before the seller confirms, and the create route validates it again.
- The chat does not answer in the language of the message when it differs from the page (Q-14 is about answers; these lines are prompts). Hebrew and English messages are both understood on either page.
- Requirements: Q-16 to Q-19, L-18, L-19 and W-13 are new; Q-6 and the scope lines change. `docs/spec.md` gets a fifth AI row and three sentences, in the PR that builds the listing-service part (spec 024, section 9).
- Cost: one Sonnet call per typed message and one per photo, about $0.10 to $0.15 for a whole listing including its generated text, bounded by a rate limit of 30 an hour per user.
- Cut order: this is the first thing to cut (section 16). Cutting it removes two routes per service and the sell view; the two listing rules (L-18, L-19) stay.
