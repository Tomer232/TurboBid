# 061B · Paper theme and type

Start after **061A**. Read the [shared spec and overrides](README.md) and phase 1 of the [UI handoff](../060-ui-photo-finish.md). Branch `feat/061b-tokens`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own the global stylesheet, theme, fonts and root layout only. Map the Paper palette and shadcn variables, typography, logical spacing, focus, selection and motion from Foundations. Record remaining component literals by owner.

The current build generates the ignored `web/src/styles/tokens.css` from the Paper column via `web/scripts/build-tokens.mjs`. Check the resulting styles before changing them. Keep a single token source and the four local swap fonts already registered by `web/src/app/fonts.ts`. Preserve SessionProvider and ConversationProvider above the changing locale in the root layout. Keep token tests and the style guard in force. Report any source mismatch before changing the design data. The reduced-motion guard must leave meaningful loading, error and auction states visible.

## Acceptance

Use the [integrated baseline](../../audit/061a-baseline.md#integrated-refresh--13-december) for changed states. Record any change to the 390 px tip and 1440 × 824 composer overlap separately from the pre-existing issue. 061D and 061F own component layout.

- U1.1 Computed root tokens match Foundations and all listed type styles in both locales.
- U1.2 Keyboard focus remains visible. Reduced motion stops decorative animation.
- U1.3 No unintended font swap overflow at 320 px or 200% zoom. Leave component literal replacement to each owner and enforce the final scan in H.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
