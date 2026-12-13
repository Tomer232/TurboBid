# 061C · Shared accessible primitives

Start after **061B**. Read the [shared spec and overrides](README.md) and phase 2 of the [UI handoff](../060-ui-photo-finish.md). Branch `feat/061c-primitives`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own web UI primitives and their tests. Restyle existing shadcn patterns for controls, field hints and errors, status badges, tabs, dialogs, popovers, menus and disclosure. Keep the external component contracts. Document any missing approved dependency before using it.

## Acceptance

- U2.1 Exercise every sheet variant and hover, focus, disabled, invalid and pending state.
- U2.2 Check focus return, Escape, keyboard traversal, accessible names and logical RTL movement.
- U2.3 The smallest interactive visual has a 44 × 44 px target and does not overlap adjacent controls.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
