# 061C · Shared accessible primitives

Start after **061B**. Read the [shared spec and overrides](README.md) and phase 2 of the [UI handoff](../060-ui-photo-finish.md). Branch `feat/061c-primitives`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own web UI primitives and their tests. Restyle existing shadcn patterns for controls, field hints and errors, status badges, tabs, dialogs, popovers, menus and disclosure. Keep the external component contracts. Document any missing approved dependency before using it.

## Decisions from 061B

Follow the [Foundations table and phase 2](../060-ui-photo-finish.md) when older token descriptions disagree. Keep `docs/design/tokens.json` as the single generated source. The 061C owner may add the shared form label style (Barlow 600, 14/20), place `label` under mono for English pills, correct radius usage notes and add a named 2 px photo radius. Keep Hebrew overrides, the four local faces and existing token values. Use 3 px on controls and pills, 5 px on cards, menus and popovers, 8 px on dialogs. Leave photo components and other screens to their owners. Tests must exercise the generated CSS and computed HE/EN styles. Do not edit generated output.

Preserve the current component APIs and existing consumers. Check a 40 px visual inside a non-overlapping 44 px hit area, keyboard operation, reduced motion and functional feedback. Keep the current global breakpoints until 061H. No route, session, proxy or catalogue edits.

## Acceptance

- U2.1 Exercise every sheet variant and hover, focus, disabled, invalid and pending state.
- U2.2 Check focus return, Escape, keyboard traversal, accessible names and logical RTL movement.
- U2.3 The smallest interactive visual has a 44 × 44 px target and does not overlap adjacent controls.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
