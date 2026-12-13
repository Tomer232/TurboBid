# 061H · Responsive, RTL and accessibility audit

Start after **061G**. Read the [shared spec and overrides](README.md) and phase 7 of the [UI handoff](../060-ui-photo-finish.md). Branch `feat/061h-responsive`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own cross-screen corrections after route owners finish. Cover every mapped surface with long mixed-language text, maximum bids, missing photos, overlays, safe areas, keyboard, error and loading states. Audit tokens, layout and reused components.

## Acceptance

- U7.1 All reference and boundary widths pass without clipping or unintended horizontal scrolling.
- U7.1b Own [G-16](../../audit/061a-baseline.md). Move the global medium and large breakpoints from 700 and 1000 to 768 and 1024 px. Keep the 1200 px conversation split. Align corresponding component queries, header and grid changes in the same revision. Exercise 767/768, 1023/1024 and 1199/1200 in both languages, as guest and signed in. Check focus and unsent input through resize and actual browser zoom at 200%. Record emulated widths separately. Include the chat input, gallery and menu focus treatments beyond the first three home stops.
- U7.1a Repeat U3.2a and U5.4a at 320 and 390 px in both directions and at 200% zoom. Check that long tip text and a raised keyboard leave a usable way to reach and dismiss each control.
- U7.1c Repeat the [061C inline control checks](C-primitives.md) on the redesigned cards, menus, chat and filters. Hit-test the edges after layout settles. A computed target can extend past a clipped card. Include the Hebrew Translate and Show original actions, a one-digit bid count, wrapped chips and notification close. Check that taps near each edge leave neighboring controls and the underlying card untouched.
- U7.2 Zero serious or critical axe findings, keyboard traps or invisible controls. Verify contrast, names, direction and live announcements manually.
- U7.3 Scan shipped components for hard-coded hex and font families, duplicate shared patterns and example data. Resolve every violation or return it to its owner.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
