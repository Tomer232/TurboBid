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

## U2.3 follow-up on aee9dad

The shared size test explicitly exempts `inline`. Several buttons using that size are standalone controls. The [control inventory](../../audit/demo-l-controls.md#targets-below-44-px) measured the notification close button at 18 × 18 and a single-digit bid history button at 14 × 44. Both still lack any expansion. Preserve the small visual where possible and give these controls the same effective minimum in both dimensions. Keep the public API and callers' absolute positioning. Allow space at the caller if an enlarged target would cover another action or be clipped.

- Reproduce both cases on the current build before changing them. Cover notification close and mark-all-read, bid count, filter removal, All photos, chat notice close and Translate / Show original. Check the remaining inline Button consumers for positioning or overlap regressions. Keep existing links, text selection, focus and event handling. No change to authentication, bidding, translation eligibility, data or copy.
- Verify actual edge hits after animation settles in Chromium, English and Hebrew at 390 and desktop. Check the closest neighbors as well. Give the notification popover a local nonempty response. Verify that an edge click closes only the popover, opens history once, removes just the intended chip or opens the expected photo. Include a wrapped chip row, a single digit and a 320 px narrow check. Avoid new horizontal scroll. Distinguish existing header overflow from control regressions. Keep the previous header and toolbar tests.
- Limit changes to the shared primitive, its utility, tests, current fragment and minimal spacing or positioning in affected inline Button consumers. Inline prose links, the header layout and page restyling remain with their assigned owners. The follow-up is local with the existing mock API. No provider or device work.

### Resume check after the interrupted inline fix

The preserved changes on top of `aee9dad` passed 33 focused unit checks and 44 of 46 browser checks locally. In both Hebrew viewports, Translate met the size calculation but failed actual edge hit testing even after the control was scrolled to the centre. Inspect which element receives each edge hit, including the original text before and after translation. Keep the real hit and neighbor tests. Correct layout, clipping or measurement at the source and retain usable spacing for wrapping text. Run the two failing cases first and repeat the full focused checks on a fresh production build.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
