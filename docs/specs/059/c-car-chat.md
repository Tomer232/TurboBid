# 059C · Ask about this car and toggle conversation

Read the [queue and shared delivery rules](../059-home-and-selling.md) and [ADR 013](../../adr/013-chat-first-selling.md) before starting. They are part of this assignment.

## Goal and baseline

Requests 3 and 7. Course §§3, 5, 8, 9. Q-1/7/11/14, W-1/2/10, I-2/10, NF-3/24/26. Inspect `web/src/components/home/Masthead.tsx`, `home/useCarousel.ts`, `chat/ChatBar.tsx`, `conversation/ConversationProvider.tsx`, `ConversationShell.tsx`, `Transcript.tsx`, `questions/CarQuestions.tsx` and `AskBar.tsx`. Ask currently links to the general input. Focus leaving the carousel releases its timer. The provider requires at least one turn, and AgentMark becomes a span while open.

## Required behavior

- **CC-1** “Ask the agent” captures the currently visible listing ID synchronously, pauses rotation immediately and opens that listing's existing detail page in conversation mode. Keep the featured photo, ID and chat subject consistent throughout the transition. A direct question must never go to home search. Avoid a second listing chat implementation.
- **CC-2** Use a one-use navigation intent keyed to the destination listing. Consume it only after CarQuestions registers the matching real subject. Allow an explicit open with zero turns. Focus the listing composer when ready. No synthetic question, public post, history count or model call just to open. Ordinary section clicks from B retain normal detail navigation. Clear expired, failed or mismatched intents and never redirect a new question to the next carousel car.
- **CC-3** Desktop ≥1200 px uses the existing chat column beside the selected car. On narrow screens open Chat first, with Chat / Car switching and independent scroll. Collapse keeps the buyer on that listing. Back returns to the same featured ID where still available, restarting a full 5-second interval only after return and release of ordinary pause conditions. Neither a bid, new search response, focus change nor removal of the item from the top seven can reassign an open conversation.
- **CC-4** The purple mark in the buyer input is always a real toggle when a composer is available. With no history, open an empty conversation ready for the first question. Press again to collapse. When a phone is showing Results or Car with chat available, the mark brings Chat to the front. In Chat it collapses to the ordinary page. Reuse the transcript's collapse behavior. Keep automatic opening after two ordinary turns unless explicitly collapsed. Explicit reopen overrides a previous collapse. Preserve draft, focus, scroll, subject and history. One input in the DOM, one listener and no submit on toggle. Localize accessible labels and expanded state. Leave full-screen seller navigation to I.
- **CC-5** Respect current seller/closed restrictions. For an own listing provide the appropriate management link, never a dead question box. If the listing has closed or vanished, show that state with return to browse. When Demo D is available, anonymous answers are private. Until then retain the authenticated question boundary and preserve the chosen ID on sign-in. No silent downgrade to public posting.

## Test and pass

1. **C1** From a clean session immediately Ask on vehicle seven at 4.99 s. Allow 30 s, change focus, update price, remove vehicle seven from ranking. Detail, subject and question request still reference seven. No find request. Back restores a valid selection and a fresh timer.
2. **C2** Open, close and reopen via the purple control at 0, 1 and 2+ turns with draft text. Repeat 10 times rapidly, during a pending request, and after resize across 1200 px. No extra requests, lost draft, jump to top or duplicate message. Update the inverse assertions in `web/e2e/conversation.spec.ts` around lines 555–574. Keep the existing draft and submission assertions.
3. **C3** A slow answer on A arrives while B is open. Keep it with A only. A new question on B contains only B's ID and its current input. Cover browser Back/Forward, same-car reopen, logo reset from A, account changes and locale switches.
4. **C4** Guest, signed-in buyer, seller, close mid-navigation, 404 and offline retry. No unauthorized or duplicate post. Mobile first shows Chat for Ask and Car for ordinary entry. Test visible focus, no keyboard obstruction and accessible names in both languages.

## Interfaces and scope

Web only. Existing detail and question routes, no new storage or endpoint. Visible response ≤150 ms, no rotation after activation, no extra AI calls. Builder owns transfer of route intent and focus timing. Do not build an alternative carousel Q&A service or add navigation solely to enlarge history.
