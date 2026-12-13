# 061F · Seller conversation and management

Start after **061E**. Read the [shared spec and overrides](README.md) and phase 5 of the [UI handoff](../060-ui-photo-finish.md). Branch `feat/061f-selling`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own seller-only presentation, upload views and recovery views. Map the old form board's mileage guard, reserve hint, edit controls and summary onto 059I. Preserve legacy deep links and existing sessions. Use 060's dated panel where supplied.

## Acceptance

- U5.1 Run I1–I6 and K1–K5 against the chat. A title needs no typing. A missing exterior allows save and blocks publish.
- U5.2 Verify invalid low mileage, missing documents, one bad photo, permission denial, retries and privacy notices.
- U5.3 Resume a pre-cutover draft and recover a failed check with the same ID, through one seller flow.
- U5.4 Repeat [G-6 and G-7](../../audit/061a-baseline.md) after restyling. Check duration controls above the composer, keyboard focus, both locales and correct navigation state during selling and on exit.
- U5.5 Close [F14](../../audit/demo-l-controls.md). Test non-owner and missing seller links for draft, checking, failed check and live fixtures. Give both the same localized unavailable heading and safe return link. Expose no private data or ownership clues. Verify retry on a service failure and reproduce or account for the observed Hebrew buyer error at 768 px.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
