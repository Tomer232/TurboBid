"use client";

import { useCallback, useState } from "react";
import { STALE_AFTER_FAILURES, useRetryWhileDue } from "@/components/auction/useLiveListing";

/** 056 Demo G: a private page whose authorized read is `behind` what the feed already showed,
 * because the read after a closure failed or answered from before it. No event will ask for
 * that read again: a closed auction leaves the feed. So, while behind, the page reads again on
 * the detail page's recovery schedule, in a visible tab only, and stops when the delays run
 * out. Returns true once `STALE_AFTER_FAILURES` of those reads have not caught up. */
export function useCatchUpReads(behind: boolean, read: () => Promise<void>): boolean {
  const [gap, setGap] = useState({ behind, missedReads: 0 });
  // A new gap starts its count again.
  if (gap.behind !== behind) setGap({ behind, missedReads: 0 });

  const readAgain = useCallback(async () => {
    await read();
    // A read that caught up ends the gap on the next render, which resets this count.
    setGap((current) => (current.behind ? { ...current, missedReads: current.missedReads + 1 } : current));
  }, [read]);
  useRetryWhileDue(behind, readAgain);

  return behind && gap.missedReads >= STALE_AFTER_FAILURES;
}
