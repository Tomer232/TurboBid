# 061D · Shared header, cards, evidence and conversation

Start after **061C**. Read the [shared spec and overrides](README.md) and phase 3 of the [UI handoff](../060-ui-photo-finish.md). Branch `feat/061d-shared`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own shared header, navigation, wordmark, eyebrow, card variants, badge pair, SourceChip, ChatBar, panel and phone sheet. Preserve provider state and current control callbacks. Use a single component per pattern. Consume existing bid and notice state.

## Acceptance

- U3.1 Verify both auth states, logo reset, locale, account and unread count.
- U3.2 Exercise all card, evidence and warning variants, missing image and both independent badge targets.
- U3.2c Add and use the shared card title style in the token source, Barlow Condensed 800 at 24/24 with −0.02em tracking and uppercase Latin. Keep Heebo for Hebrew glyphs and the existing Latin model name treatment. Use the named 2 px token on photo slots.
- U3.2a At 390 px in HE and EN, keep the open tip clear of mileage, gearbox and interactive controls. Exercise keyboard, hover and touch, including Escape and outside dismissal. For pre-051 colour-only data preserve the localized colour. A numbered seller level without groups uses its level label. Never infer groups, findings or levels from colour. Verify no accidental navigation.
- U3.2b Reproduce the [062F broken cover](../../audit/062f-open-timing.md) on full and compact cards and the rotating hero. Test an absent photo, 404 and decode failure separately. Keep the footprint and accessible HE/EN fallback, badge access and card link. No broken icon, retry loop or extra request from the fallback. A late failure for the previous car must leave the next cover intact. Show a replacement image when its source changes. Hand the same fallback to 061E.
- U3.3 Demonstrate one composer across all modes with no lost text on toggle or resize. Recheck 059A–D, including car seven and Back.
- U3.4 Reproduce [F11 and A8](../../audit/demo-l-controls.md) with signed buyer and seller at 320 px in Hebrew. Identify the overflowing element, preserve readable labels and usable targets, and verify page scroll width equals client width in both locales. Check unread count unavailable separately from zero. Repeat across the route matrix under 061H.
  - Include the signed-in seller draft page with Edit title open and reduced motion. At `56ec905` the Hebrew page exceeded 320 px by 7 px even though the editor panel and its controls fit. Check the page before and after opening the editor.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
