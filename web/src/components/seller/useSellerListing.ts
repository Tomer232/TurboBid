"use client";

import { useCallback, useEffect, useState } from "react";
import { getSellerListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { ListingDetailOut, Problem, SellerListingDetailOut, UserOut } from "@/lib/api/types";

export const CHECKING_POLL_INTERVAL_MS = 3_000;

/** W-3: the listing as its seller sees it, loaded once the user is known and re-fetched every
 * 3 seconds while it is being checked. */
export function useSellerListing(listingId: string, user: UserOut | undefined) {
  const [listing, setListing] = useState<SellerListingDetailOut | ListingDetailOut | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const reload = useCallback(
    () =>
      getSellerListing(listingId).then(
        (fresh) => {
          setListing(fresh);
          setProblem(null);
        },
        // A failed re-fetch keeps the listing on screen; the next one tries again.
        (error: unknown) => setProblem(problemOf(error)),
      ),
    [listingId],
  );

  const signedIn = user !== undefined;
  useEffect(() => {
    if (signedIn) void reload();
  }, [signedIn, reload]);

  const checking = listing?.status === "checking";
  useEffect(() => {
    if (!checking) return;
    const poller = setInterval(reload, CHECKING_POLL_INTERVAL_MS);
    return () => clearInterval(poller);
  }, [checking, reload]);

  return { listing, problem, reload };
}
