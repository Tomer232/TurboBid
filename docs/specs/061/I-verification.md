# 061I · Independent visual and functional acceptance

Start after **061H and Demo L**. Read the [shared spec and overrides](README.md) and phase 8 of the [UI handoff](../060-ui-photo-finish.md). Branch `chore/061i-verification`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own independent evidence and regression tests only. Compare after captures to A's baseline and mapped artboards. Run the handoff checklist with the substitutions in this packet, the 059J journeys and Demo L regressions on the same final revision. Demo M then reruns the entire release matrix.

## Acceptance

- U8.1 Compare every mapped screen, state and reference size. Require ≤4 px spacing difference on unchanged designs and exact approved colors and type.
- U8.2 Attach the before/after pairs, differences, route map and real data gaps to the final review.
- U8.3 Report every gate by revision as pass, fail or unverified. Return fixes to their owners and rerun affected checks. No live claims from offline runs.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
