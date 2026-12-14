# 025 Wide photo collage

Apply the supplied desktop reference to both the listing gallery (where 2–4 photos currently appear below the cover) and the home Featured banner. This supersedes 020 HM-2, CP-2 and their layout assertions. No API or data changes.

On desktop, the image band should occupy about 89% of a wide viewport up to 1700px, aligned sensibly with the page at smaller widths. Target a 4.1:1 width-to-height ratio. The cover occupies about 62.5% of the width on the physical left in both locales. Use the remaining width for up to four photos in upload order, edge-to-edge with approximately 2px gutters. With one extra, fill the side; with two, stack them; with three, let one span two cells; with four use a 2x2 grid. No duplicates, empty cells or secondary row under the banner. Crop images with object-fit cover; never deform them. With no side photos retain the shallow desktop band.

Keep mobile usable with its existing cover and accessible access to all listing photos. Preserve keyboard and viewer behavior, carousel controls, overlay legibility and bid/view-all actions in both locales. Do not change other sections. Update relevant existing tests and old spec assertions. Validate desktop geometry for 2, 4 and 5 photos, mobile overflow and viewer access using the project's local browser test tooling. Add changelog.

## Photo Finish amendment approved by Tomer on 14 December 2026

On the listing page, place the price and bid controls immediately after the photos. Show the badges and their full evidence notice next. Keep the bid action clear of the pinned chat bar on laptop screens, even when the badges require a short scroll.

At widths of 768 px and above, keep the photo band at full content width. Use the 4.1:1 ratio when space permits and cap the height at `max(200px, 100svh - 560px)` on shorter screens. Verify the ratio on tall screens and check that the bid action is visible and clickable at 1440 × 824, 1366 × 768 and 1280 × 720 in both languages.
