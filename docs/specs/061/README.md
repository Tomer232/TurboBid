# 061 · Photo Finish delivery

[Queue](../../next-steps.md) · [Original UI handoff](../060-ui-photo-finish.md) · [Flow decision](../../adr/013-chat-first-selling.md) · [Demo contracts](../../adr/015-demo-contracts.md)

Tomer confirmed on 13 December that the full redesign ships **before Wednesday**, followed by another release run. The handoff keeps its original filename for existing links. Assign 061A–I for design and 060 for registry comparisons. One branch and PR per row. One web writer at a time. Read-only screen comparisons can run concurrently. Use the [dispatch table](../../next-steps.md) for feature prerequisites.

- [061A · Route and canvas inventory](A-baseline.md) on the current baseline, refresh changed captures before restyling.
- [061B · Paper theme and type](B-tokens.md) after 061A
- [061C · Shared accessible primitives](C-primitives.md) after 061B
- [061D · Shared header, cards, evidence and conversation](D-shared.md) after 061C
- [061E · Browse, results and auctions](E-buying.md) after 061D and the integrated functional baseline in Demo M
- [061F · Seller conversation and management](F-selling.md) after 061E
- [061G · Accounts and system pages](G-account.md) after 061F
- [061H · Responsive, RTL and accessibility audit](H-responsive.md) after 061G
- [061I · Independent visual and functional acceptance](I-verification.md) after 061H and Demo L.

## Which source governs

- Start with the [rebuilt editable canvas](https://claude.ai/artifact/Es285xChbzyo2cfP22aoaj) and map the source document's alternate link in A. Use the rebuilt screens and Paper Foundations for visual details. Discard the superseded mock boards, light/dark token columns and invented data. Retain editable elements in the design file. Screenshots are comparison evidence only. If a board is unavailable, record it as unverified and withhold its visual sign-off.
- Product contracts, evidence wording and access rules govern behavior. Keep 059's clean logo, seven ranked live cars or fewer, real count, separate short badge tips, pinned Ask and two-way toggle. Keep buyer answers factual. Display actual server ranking, never the canvas scoring formula, guesses about disclosure or a hard-coded list. An unclear second search preserves the previous valid results. A valid empty query result can show no matches.
- At cutover keep Auctions and Closed auctions. Sell starts in chat with the short plate hint. No competing Sell tab or standalone form build. Reuse the form board for field styling, preview edits and legacy recovery. Replace the handoff's Create draft test with acknowledged private save, resume and explicit publish through 059I. A user can defer required items and remain private. Never change signed or guest visibility to match a mock.
- Desktop header is 76 px plus a 1 px rule. Phone uses the 56 px header and rule below 768. Use 1024 for ordinary tablet grids and sidebars, **1200** for the existing split conversation. Below 1200 use the single-pane toggle. Test 320, 390, 767/768, 1023/1024, 1199/1200, 1366, 1440 and the 1440 × 900 laptop with 824 visible pixels. Phone reference is 390 × 844. A 34–42 px visual still has a 44 × 44 minimum hit area.
- Mirror layout and logical spacing in Hebrew. Use Heebo, preserve numeric and plate order with isolation, test keyboard order and reduced motion. In account lists use MyBidOut.listing.mileage and SellerListingOut.mileage inherited from ListingOut. For an absent value, including an incomplete intake, render an em dash. Zero remains zero. Never ship [KM], a fabricated number or another network call.
- All phases implement course §§2–3 and 9, W-1–13 as applicable, I-1–13 and NF-1/26. Keep existing routes, models, roles and calls. Zero extra model calls, zero new endpoints, zero real photos or account details in saved evidence. Use existing libraries and tokens. No generated theme. Follow the [delivery rules](../../next-steps.md) and the source phase's full checklist unless superseded above. No cross-phase cleanup.
