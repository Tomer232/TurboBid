"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { getBids, getListing, getMyBids } from "@/lib/api/listing-browser";
import type { BidOut, BidPlacedOut, ListingDetailOut } from "@/lib/api/types";
import { coalesced } from "@/lib/live/coalesced";
import { liveFeed, type FeedStatus } from "@/lib/live/feed";
import {
  confirmedStanding,
  needsStandingCheck,
  standingFromMyBids,
  standingFromOwnBid,
  type BidStanding,
} from "./bid-standing";
import { bidsUpToPrice, liveListingReducer, openLiveListing, type PricePulse } from "./live-listing-state";

/** ADR 015: while the stream is down, poll canonical data at the existing interval. */
export const POLL_INTERVAL_MS = 5_000;
/** 056 Demo G: a new price is accented for this long. */
export const PULSE_MS = 500;
/** Failed refreshes in a row before the figures are shown as stale. */
export const STALE_AFTER_FAILURES = 2;
const TICK_MS = 1_000;

export interface LiveListing {
  listing: ListingDetailOut;
  /** Newest first, one row per bid, none above the current price. */
  bids: BidOut[];
  /** The server's clock, to count down with. */
  nowMs: number;
  /** The server's clock has passed `ends_at` and no closure has arrived yet: no bidding. */
  hasEnded: boolean;
  /** Reads the listing, its bids and the viewer's standing again; coalesced. */
  refresh: () => Promise<void>;
  /** This browser's accepted bid (201), in whichever order it and its feed event arrive. */
  applyBid: (placed: BidPlacedOut) => void;
  /** `idle` once the auction has closed. Poll-backed while `reconnecting`. */
  connection: FeedStatus;
  /** The last two refreshes failed: what is shown may be behind. */
  stale: boolean;
  /** Set for `PULSE_MS` after each newly accepted price, never on a load or a repeat. */
  pulse: PricePulse | null;
  /** The signed-in viewer's confirmed standing; null for a guest, the seller, a viewer who
   * has not bid, and while a newer bid is being checked. */
  standing: BidStanding | null;
}

/** B-7, 056 Demo G: the listing and its bids kept current from the shared live feed, with
 * the 5 s poll while the feed is down, and the server's clock to count down with. */
export function useLiveListing(initialListing: ListingDetailOut, initialBids: BidOut[]): LiveListing {
  const [state, dispatch] = useReducer(liveListingReducer, undefined, () =>
    openLiveListing(initialListing, initialBids),
  );
  // The first render shows the time left as of the server's answer, on the server and in
  // the browser alike; the device clock only measures how much time has passed since.
  const [nowMs, setNowMs] = useState(() => Date.parse(initialListing.server_time));
  const [feedStatus, setFeedStatus] = useState<FeedStatus>("idle");
  const [failedRefreshes, setFailedRefreshes] = useState(0);
  const [openedFrom, setOpenedFrom] = useState(initialListing);

  // Another listing in the same component, or the server's newer render of this one.
  if (initialListing.id !== openedFrom.id || initialListing.server_time !== openedFrom.server_time) {
    setOpenedFrom(initialListing);
    if (initialListing.id === openedFrom.id) {
      dispatch({ type: "read", listing: initialListing, bids: initialBids });
    } else {
      dispatch({ type: "opened", listing: initialListing, bids: initialBids });
      setNowMs(Date.parse(initialListing.server_time));
      setFeedStatus("idle");
      setFailedRefreshes(0);
    }
  }

  const { listing } = state.auction;
  const listingId = listing.id;
  const isLive = listing.status === "live";
  const viewerId = useStandingViewer(listing);
  const reads = useRef<{ refresh: () => Promise<void>; checkStanding: () => Promise<void> } | null>(null);
  const clock = useServerClock(initialListing, setNowMs);

  useEffect(() => {
    let active = true;
    const readPublic = coalesced(async () => {
      try {
        const [fresh, history] = await Promise.all([getListing(listingId), getBids(listingId)]);
        if (!active) return;
        clock.observe(fresh.server_time);
        dispatch({ type: "read", listing: fresh, bids: history.items });
        setFailedRefreshes(0);
      } catch {
        if (active) setFailedRefreshes((failures) => failures + 1);
      }
    });
    const readStanding = coalesced(async () => {
      if (viewerId === null) return;
      try {
        const record = standingFromMyBids(await getMyBids(), viewerId, listingId);
        if (active && record !== null) dispatch({ type: "standing", record });
      } catch {
        // The standing stays unconfirmed until the next check.
      }
    });
    reads.current = {
      refresh: async () => {
        await Promise.all([readPublic(), readStanding()]);
      },
      checkStanding: readStanding,
    };
    return () => {
      active = false;
      reads.current = null;
    };
  }, [listingId, viewerId, clock]);

  const refresh = useCallback(async () => {
    await reads.current?.refresh();
  }, []);

  useEffect(() => {
    if (!isLive) return;
    return liveFeed().subscribe(listingId, {
      onEvents: (events) => {
        dispatch({ type: "events", events });
        // The closing event does not name the winner.
        if (events.some((event) => event.type === "auction.closed")) void reads.current?.refresh();
      },
      onRecover: () => void reads.current?.refresh(),
      onStatus: setFeedStatus,
    });
  }, [isLive, listingId]);

  const connection: FeedStatus = isLive ? feedStatus : "idle";
  // A failed recovery read leaves a gap that no event will fill, so it is retried too.
  const shouldPoll =
    connection === "reconnecting" || (failedRefreshes > 0 && (connection === "live" || connection === "connecting"));
  useEffect(() => {
    if (!shouldPoll) return;
    const poller = setInterval(() => void reads.current?.refresh(), POLL_INTERVAL_MS);
    return () => clearInterval(poller);
  }, [shouldPoll]);

  const standingCheckDue = needsStandingCheck(state.standing, listing, viewerId);
  useEffect(() => {
    if (standingCheckDue) void reads.current?.checkStanding();
  }, [standingCheckDue, listing.bid_count, listing.status, viewerId]);

  const { pulse } = state;
  useEffect(() => {
    if (pulse === null) return;
    const timer = setTimeout(() => dispatch({ type: "pulse_ended", key: pulse.key }), PULSE_MS);
    return () => clearTimeout(timer);
  }, [pulse]);

  const applyBid = useCallback(
    (placed: BidPlacedOut) => {
      dispatch({ type: "own_bid", listingId, placed });
      if (viewerId !== null) dispatch({ type: "standing", record: standingFromOwnBid(placed, viewerId, listingId) });
    },
    [listingId, viewerId],
  );

  const bids = useMemo(() => bidsUpToPrice(state.auction), [state.auction]);
  const endsAtMs = listing.ends_at === null ? null : Date.parse(listing.ends_at);

  return {
    listing,
    bids,
    nowMs,
    hasEnded: isLive && endsAtMs !== null && nowMs >= endsAtMs,
    refresh,
    applyBid,
    connection,
    stale: failedRefreshes >= STALE_AFTER_FAILURES,
    pulse,
    standing: confirmedStanding(state.standing, listing, viewerId),
  };
}

/** The signed-in viewer who can hold a standing here, or null: a guest, a session still
 * loading, or the seller. No private read is made for them. */
function useStandingViewer(listing: ListingDetailOut): string | null {
  const { user } = useSession();
  if (user === undefined || user === null || user.id === listing.seller.id) return null;
  return user.id;
}

/** Ticks `setNowMs` once a second with the server's clock, as last learned from a listing
 * read: the device clock only measures time passed since. */
function useServerClock(initialListing: ListingDetailOut, setNowMs: (nowMs: number) => void) {
  const serverMinusDeviceMs = useRef(0);
  const latestServerTimeMs = useRef(Number.NEGATIVE_INFINITY);
  const clock = useMemo(
    () => ({
      observe(serverTime: string) {
        const serverTimeMs = Date.parse(serverTime);
        // A late answer carries an older clock reading.
        if (serverTimeMs < latestServerTimeMs.current) return;
        latestServerTimeMs.current = serverTimeMs;
        serverMinusDeviceMs.current = serverTimeMs - Date.now();
      },
    }),
    [],
  );

  const { id, server_time: initialServerTime } = initialListing;
  useEffect(() => {
    latestServerTimeMs.current = Number.NEGATIVE_INFINITY;
    clock.observe(initialServerTime);
    const ticker = setInterval(() => setNowMs(Date.now() + serverMinusDeviceMs.current), TICK_MS);
    return () => clearInterval(ticker);
  }, [id, initialServerTime, clock, setNowMs]);

  return clock;
}
