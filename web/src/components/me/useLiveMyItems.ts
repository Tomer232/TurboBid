"use client";

import { useEffect, useRef, useState } from "react";
import { POLL_INTERVAL_MS } from "@/components/auction/useLiveListing";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import { problemOf } from "@/lib/api/request";
import type { ListingOut, Problem } from "@/lib/api/types";
import { coalesced } from "@/lib/live/coalesced";
import type { ListingEvent } from "@/lib/live/events";
import { useListingFeeds } from "./useListingFeeds";

type Result<Page> = Page | { problem: Problem };
type AuctionFields = Pick<ListingOut, "id" | "status" | "bid_count">;

interface Loaded<Page> {
  userId: string;
  result: Result<Page>;
  failedReads: number;
}

interface LiveMyItemsOptions<Item, Page extends { items: Item[] }> {
  /** An authorized read of the signed-in user's whole list. */
  load: () => Promise<Page>;
  listingOf: (item: Item) => AuctionFields;
  /** The events that change what the page shows. */
  follows: ListingEvent["type"][];
}

/** Whether the event is newer than the listing as the page shows it. A replay or an event
 * the last read already holds asks for nothing. */
function isNewer(event: ListingEvent, listing: AuctionFields): boolean {
  if (listing.status !== "live") return false;
  return event.type === "auction.closed" || event.bid_count > listing.bid_count;
}

/** W-4, W-6, 056 Demo G: the signed-in user's own list, read again through the same
 * authorized API whenever the live feed shows that one of its running auctions took a bid or
 * closed, on feed recovery, and every 5 s while the feed is down. Reads run one at a time,
 * so a slower earlier answer never replaces a later one; answers for a previous account or
 * after sign-out are dropped. A failed later read keeps the last list. */
export function useLiveMyItems<Item, Page extends { items: Item[] }>({
  load,
  listingOf,
  follows,
}: LiveMyItemsOptions<Item, Page>): Result<Page> | null {
  const userId = useSignedInUser()?.id;
  const [loaded, setLoaded] = useState<Loaded<Page> | null>(null);
  const readAgain = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    const read = coalesced(async () => {
      try {
        const page = await load();
        if (active) setLoaded({ userId, result: page, failedReads: 0 });
      } catch (error) {
        if (!active) return;
        setLoaded((previous) =>
          previous?.userId === userId && !("problem" in previous.result)
            ? { ...previous, failedReads: previous.failedReads + 1 }
            : { userId, result: { problem: problemOf(error) }, failedReads: 1 },
        );
      }
    });
    readAgain.current = read;
    void read();
    return () => {
      active = false;
      readAgain.current = null;
    };
  }, [userId, load]);

  const current = loaded !== null && loaded.userId === userId ? loaded : null;
  const shown = current !== null && !("problem" in current.result) ? current.result.items.map(listingOf) : [];
  const running = shown.filter((listing) => listing.status === "live");

  const connection = useListingFeeds(
    running.map((listing) => listing.id),
    {
      onEvents: (events) => {
        const changed = events.some((event) => {
          const listing = running.find(({ id }) => id === event.listing_id);
          return follows.includes(event.type) && listing !== undefined && isNewer(event, listing);
        });
        if (changed) void readAgain.current?.();
      },
      onRecover: () => void readAgain.current?.(),
    },
  );

  // A failed read leaves a gap that no event will fill, so it is retried too.
  const failedReads = current?.failedReads ?? 0;
  const shouldPoll =
    connection === "reconnecting" || (failedReads > 0 && (connection === "live" || connection === "connecting"));
  useEffect(() => {
    if (!shouldPoll) return;
    const poller = setInterval(() => void readAgain.current?.(), POLL_INTERVAL_MS);
    return () => clearInterval(poller);
  }, [shouldPoll]);

  return current?.result ?? null;
}
