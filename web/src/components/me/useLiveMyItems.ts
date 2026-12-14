"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { POLL_INTERVAL_MS, STALE_AFTER_FAILURES } from "@/components/auction/useLiveListing";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";
import { coalesced } from "@/lib/live/coalesced";
import type { ListingEvent } from "@/lib/live/events";
import type { FeedStatus } from "@/lib/live/feed";
import { NO_AUCTIONS, withFeedEvents, withReadListings, type AuctionFigures, type LiveAuctions } from "./live-auctions";
import { useCatchUpReads } from "./useCatchUpReads";
import { useListingFeeds } from "./useListingFeeds";

type Result<Page> = Page | { problem: Problem };

interface Loaded<Page> {
  userId: string;
  result: Result<Page>;
  failedReads: number;
  auctions: LiveAuctions;
}

interface LiveMyItemsOptions<Item, Page extends { items: Item[] }> {
  /** An authorized read of the signed-in user's whole list. */
  load: () => Promise<Page>;
  listingOf: (item: Item) => AuctionFigures;
  /** The events after which the page needs the private read again. Every bid and closure
   * moves the shown figures without one. */
  rereadOn: ListingEvent["type"][];
}

export interface LiveMyItems<Page> {
  result: Result<Page> | null;
  /** The figures each row shows, the newest of its read and the feed. */
  auctions: LiveAuctions;
  connection: FeedStatus;
  /** `STALE_AFTER_FAILURES` reads failed, or did not catch up with a closure, in a row: the
   * figures may be behind. */
  stale: boolean;
}

/** Whether the event is newer than the auction as the page shows it. A replay or an event
 * the page already holds asks for nothing. */
function isNewer(event: ListingEvent, auction: AuctionFigures): boolean {
  if (auction.status !== "live") return false;
  return event.type === "auction.closed" || event.bid_count > auction.bid_count;
}

/** W-4, W-6, 056 Demo G: the signed-in user's own list. Bids and closures from the live feed
 * move each running auction's figures at once; the events in `rereadOn` also read the list
 * again through the same authorized API, as do feed recovery and a 5 s poll while the feed is
 * down. Reads run one at a time, so a slower earlier answer never replaces a later one;
 * answers for a previous account or after sign-out are dropped. A failed later read keeps
 * the last list. A closure the last read has not seen is read again until it has. */
export function useLiveMyItems<Item, Page extends { items: Item[] }>({
  load,
  listingOf,
  rereadOn,
}: LiveMyItemsOptions<Item, Page>): LiveMyItems<Page> {
  const userId = useSignedInUser()?.id;
  const [loaded, setLoaded] = useState<Loaded<Page> | null>(null);
  const readAgain = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    const read = coalesced(async () => {
      try {
        const page = await load();
        if (!active) return;
        setLoaded((previous) => {
          const known = previous?.userId === userId ? previous.auctions : NO_AUCTIONS;
          const auctions = withReadListings(known, page.items.map(listingOf));
          return { userId, result: page, failedReads: 0, auctions };
        });
      } catch (error) {
        if (!active) return;
        setLoaded((previous) =>
          previous?.userId === userId && !("problem" in previous.result)
            ? { ...previous, failedReads: previous.failedReads + 1 }
            : { userId, result: { problem: problemOf(error) }, failedReads: 1, auctions: NO_AUCTIONS },
        );
      }
    });
    readAgain.current = read;
    void read();
    return () => {
      active = false;
      readAgain.current = null;
    };
  }, [userId, load, listingOf]);

  const readCurrent = useCallback(async () => {
    await readAgain.current?.();
  }, []);

  const current = loaded !== null && loaded.userId === userId ? loaded : null;
  const auctions = current?.auctions ?? NO_AUCTIONS;
  const running = [...auctions.figures.values()].filter((auction) => auction.status === "live");

  const connection = useListingFeeds(
    running.map((auction) => auction.id),
    {
      onEvents: (events) => {
        const needsRead = events.some((event) => {
          const auction = running.find(({ id }) => id === event.listing_id);
          return rereadOn.includes(event.type) && auction !== undefined && isNewer(event, auction);
        });
        setLoaded((previous) => {
          if (previous === null || previous.userId !== userId) return previous;
          const auctions = withFeedEvents(previous.auctions, events);
          return auctions === previous.auctions ? previous : { ...previous, auctions };
        });
        if (needsRead) void readAgain.current?.();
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

  const rows = current === null || "problem" in current.result ? [] : current.result.items.map(listingOf);
  const closureUnread =
    rereadOn.includes("auction.closed") &&
    rows.some((row) => row.status !== "closed" && auctions.figures.get(row.id)?.status === "closed");
  const catchUpStale = useCatchUpReads(closureUnread && !shouldPoll, readCurrent);

  return {
    result: current?.result ?? null,
    auctions,
    connection,
    stale: failedReads >= STALE_AFTER_FAILURES || catchUpStale,
  };
}
