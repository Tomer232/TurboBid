# 049 · Conversational browsing on phones and desktop

Tomer approved this interaction on 12 Dec. Extends 015, 033, 046 and 048 for the web. Keep the existing find and listing question routes, Q-7 listing isolation, Q-11, Q-14, W-8 and I-11. No new model, dependency or paid call.

## Goal

Buyers can refine a search, inspect a car, return home and inspect another car without losing the conversation. The page determines the subject of the next question.

## Behavior

1. Keep the current single-turn layout. After the second buyer submission show the conversation. Only buyer turns count. Keep previous messages, concise answers and links to restore earlier searches. Offer collapse, reopen and a deliberate new conversation. Preserve the actual ChatBar, haze, purple ScanText mark, typography, palette, RTL, focus treatment, attachment and submit controls in every layout. The standalone HTML concept illustrated behavior only.
2. On a wide screen place a roughly 30% chat column at inline start beside the ordinary results or car page. Let both scroll independently. Keep the header shared, the composer in the chat column and all page controls accessible. Reflow cards and car details to their available width. Never cover the page with a growing transcript.
3. On phones and narrow windows show one full-width pane at a time. A compact switch shows Chat and Results (or Car on a listing). Preserve scroll, typed drafts and tab state within the current route. Show results after a successful search, keep a listing answer accessible in Chat, and open a newly visited car on its Car view. Make the composer reachable with the software keyboard, safe area and zoom. No duplicate inputs, horizontal overflow or hidden bid controls.
4. Keep buyer history across internal navigation including the logo, Back and Forward. Scope to the tab and current account. Reset on sign-out, account switch and explicit reset. Never mix with seller drafts. Do not persist private question bodies or files to disk. Ordinary home means search, with no active listing. Keep history accessible without trapping buyers in prior results.
5. Use the rendered listing ID and its public title immediately on navigation, even for a car outside prior results. Show an understated muted, accessible context line with the car name above the composer and a divider when the subject changes in history. Show a search context on return home. Identify the active car without requiring a message or prefetching private evidence.
6. Bind each turn, draft, pending reply and citation to its original listing ID. Never send previous listing text, chat history or search terms into a public listing question. Do not carry an unsent draft into another car. Respect existing auth, own-car and closed-auction behavior. Keep moderation, translation, refusal and error handling. No extra model request on navigation.
7. Preserve accumulated constraints on short search refinements, support replacing/removing a requirement and restoring a prior search against fresh inventory. Keep search context separate from listing questions. For explicit comparison of two previously viewed cars use only clearly attributed public facts available for both, mark unknowns and keep comparisons private. Never publish a comparison or fabricate a claim. Preserve the sell flow.

## Verification

Test EN and HE at 360px and desktop. Cover sports car → under 80k → automatic only → include manual too → restore. Check first and second turns, split, collapse, phone switching, scrolling, focus and reset. Use the mock API for A → logo → unrelated B → “is this plugin?” and Hebrew equivalent. Assert only B receives the new question, the exact text is unchanged and the visible label names B. Test late A answer, Back, direct entry, sign-out and owner/closed states. Reuse the existing listing evidence and question response. No public test questions. Run affected tests, browser flows, typecheck, lint, style and translations. Record limitations.
