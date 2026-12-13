# 061E · Browse, results and auctions

Start after **061D and the functional baseline in Demo M**, which includes Demo D, G, H and I, 056, 057 and 059J. Read the [shared spec and overrides](README.md) and phase 4 of the [UI handoff](../060-ui-photo-finish.md). Branch `feat/061e-buying`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own route presentation for home, closed, find, live and closed detail including gallery, auction, citations and Q&A. Use shared components. Preserve existing navigation, filtering, pricing, badges, private answers, source permissions and server ranking.

## Acceptance

- U4.1 Cover idle, pending, refinement, valid zero, refusal with previous results retained, Show more, filter removal, top match and Back. Exercise both [E16](../056/E-ai-reliability.md) refinements. The “fun manual car” suggestion uses the same meaning as typing it. Only explicit sports wording requests a sports filter. Check both languages.
- U4.2 Exercise lightbox, badge panels, keyboard source popovers, show more Q&A, guest preview, confirmed bid, price pulse and closed state.
- U4.2c Define and use the bid confirmation amount style in the token source, IBM Plex Mono 500 at 40/44 with −0.04em tracking and tabular digits. Check the maximum amount and its currency at 320 px in both directions.
- U4.2a Preserve 060 RI-5. Show no panel or placeholder when model figures are unavailable or the car is a personal import. Keep dated population data visually distinct from badge evidence. Test both reasons for withholding mileage.
- U4.2b Use U3.2b in the gallery and viewer. Exercise a missing cover alongside valid photos, all failed, no photos and a changed source. Preserve access to working photos, focus return and Back. Count repeated requests for the same failed URL separately from requests for other images. Keep recovery possible on a later visit.
- U4.3 Keep the selected car stable through rank and stream changes. The hero and composer fit 1440 × 824.
- U4.4 Recheck [A1, F9 and HM3](../../audit/demo-l-controls.md). Verify accessible pause and resume of automatic rotation, reduced motion, the enlarged photo viewer and a clean public listing URL that opens as a guest. Preserve separate controls, car identity and keyboard access.
- U4.5 On normal card activation by tap, click or Enter, show the destination or visible, localized pending feedback on that card within 200 ms. Verify it with delayed and fast responses, both locales and reduced motion. Clear on success, failure, cancelled navigation and Back. Avoid flashing a late indicator on fast opens. Leave modified clicks, badge actions, Ask and the pressed-car guards intact. Preserve current price reads, with no new requests, route prefetch, loading route or cache changes. Test a bid change between rendering the card and opening the listing. Hand the tested revision to [062F](../062/F-open-timing.md) for the repeat.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
