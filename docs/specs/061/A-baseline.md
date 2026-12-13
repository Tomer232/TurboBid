# 061A · Route and canvas inventory

Start on the synced baseline. Repeat affected captures once the current PRs integrate. Read the [shared spec and overrides](README.md) and phase 0 of the [UI handoff](../060-ui-photo-finish.md). Branch `chore/061a-baseline`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Design evidence only. Map every localized route and all shared component sheets to the current editable canvas. Record missing and extra states, including account, guest private questions, live banners, gallery review, seller recovery and closed pages.

## Acceptance

- U0.1 Capture before views of every route at the three reference sizes using local mocks.
- U0.2 Map every board to a route, compatibility-only flow or component. Record dimensions, chosen canvas revision and every intentional difference.
- U0.3 Reproduce the prototype MX-5 refinement separately, report its source and hand off E16. A prototype result is never a backend diagnosis.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
