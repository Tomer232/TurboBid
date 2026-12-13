# 062F · Measure card-to-listing delay

Read-only performance investigator on a named baseline, repeat after 061E. Course §§3, 9. W-1/2, NF-1/26. Follow the [queue](../../next-steps.md). Local mocks only until live work resumes.

## Goal

Measure the listing navigation path before deciding on prefetch. Capture click, route response, requests, visible photo, actionable price and interaction timing. Break out route, no-store data, image transfer and hydration using existing local tools.

## Interfaces and boundaries

Use at least 20 cold and 20 warm opens per phone and desktop profile with fixed fixture delays. Include Back, missing image, signed owner and guest. Record median, nearest-rank p95, failures, bytes and duplicate calls. Use zero real customer data and no provider calls.

## Acceptance

O1 Return a reproducible waterfall with revision, locale, cache conditions and the longest blocking step. O2 Recommend one measured change or no change, with a freshness and privacy check. No prefetch, loading route or cache policy change in this assignment.

## Repeat after 061E

Use the [reviewed baseline](../../audit/062f-open-timing.md) and an isolated build of the accepted 061E revision. Keep the original mock delays, cache setup, CPU throttle and both locales. Repeat 20 cold and warm pairs with Back per guest, owner, broken-photo and no-photo cell on both profiles. Log actual host load and repeat the guest sample under lower contention if possible. Keep physical devices and direct loads separate. Compare the same action mark across revisions and report the URL mark separately.

Check the clicked listing ID and card origin on every open, excluding Ask. Adapt selectors to the current DOM. Record the first visible feedback on the activated card or destination, its accessible name, and every miss over 200 ms. An attribute on a hidden element cannot pass. Count requests by URL, distinguishing repeat failures for one cover from other photos. Check the fallback, Back scroll and fresh price. Route any failures to 061E before the final release run.

The owner chooses evidence format and fixture organization. Escalate any change to scope, cost or service contracts.
