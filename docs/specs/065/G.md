# 065G · Capture visible cars before the layout changes

## Goal

Know which cars the buyer could see at the instant of sending. Implements course spec §§2–5. Read the [shared rules](README.md) and [ADR 017](../../adr/017-demo-conversation.md). Dependencies A. Scope is web marketplace.

## Functional requirements and interfaces

W-1/2, DJ-6. Each paragraph below is required.

Register live home, carousel, section and search cards by immutable listing ID and occurrence. At submit before focus, resize or split transition snapshot visible occurrences with section, bounds, visual order, active slide, displayed name, year, colour evidence if available, price and view generation. Exclude hidden slides, skeletons, offscreen, fully obscured and stale nodes. Include a card if its photo or identity line is at least half visible. Order top to bottom then RTL right to left or LTR left to right. Keep positions for directional references and deduplicate by ID for identity.

Expose an immutable web-local snapshot per turn to H with active results, focused listing and last resolved ID kept separately. Remove unmounted entries, reset on Buy or new search generation. No screenshots, DOM text dumps, per-scroll network requests or model calls. Max 32 distinct visible IDs, mark overflow and refuse ambiguous selection.

## Nonfunctional requirements

Apply the [shared budgets and failure rules](README.md#budgets) including 150 ms local feedback, zero unapproved writes and no added paid calls beyond this task’s allowance.

## Acceptance criteria

G1. Test one Toyota rendered twice, two different blue cars, lazy cards, carousel rotation, split resizing, sticky composer, scroll, filters and Back. Snapshot remains stable across a delayed response.

G2. At desktop RTL and narrow LTR assert exact ordered IDs before first Enter and after scroll. No observation after unmount.

## Out of scope and open implementation decisions

No language parsing. Builder chooses measurement strategy.
