"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { getBids, getListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { BidOut, BidPlacedOut, ListingDetailOut } from "@/lib/api/types";
import { coalesced } from "@/lib/live/coalesced";
import { liveFeed, type FeedStatus } from "@/lib/live/feed";
import { allowsNewAttempt, decideRecovery, unverified, type BidRecovery } from "./bid-recovery";
import {
  confirmedStanding,
  isStandingSettled,
  needsStandingCheck,
  standingFromMyBids,
  standingFromOwnBid,
  type AuctionPosition,
  type BidStanding,
} from "./bid-standing";
import { bidsUpToPrice, liveListingReducer, openLiveListing, type PricePulse } from "./live-listing-state";
import { findMyBid, type MyBidSearch } from "./my-bid-search";

/** What a fresh read found: the current listing, a car that is gone, or no answer. */
export type Refreshed = { kind: "listing"; listing: ListingDetailOut } | { kind: "missing" } | { kind: "failed" };

/** ADR 015: while the stream is down, poll canonical data at the existing interval. */
export const POLL_INTERVAL_MS = 5_000;
/** 056 Demo G: a new price is accented for this long. */
export const PULSE_MS = 500;
/** Failed refreshes in a row before the figures are shown as stale. */
export const STALE_AFTER_FAILURES = 2;
/** Badges, documents and facts have no event: a healthy stream reads the listing this often. */
export const FACTS_REFRESH_MS = 60_000;
/** A read that must not be left failed is retried after each of these delays, then left to
 * the next event, poll or return to the tab. */
export const RECOVERY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000] as const;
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
  /** 056 Demo B: reads the listing and its bids in requests of its own, never joining a read
   * already in flight, applies them, and says whether the car is still there. */
  readFresh: () => Promise<Refreshed>;
  /** This browser's accepted bid (201), in whichever order it and its feed event arrive. */
  applyBid: (placed: BidPlacedOut) => void;
  /** `idle` once the auction has closed. Poll-backed while `reconnecting`. */
  connection: FeedStatus;
  /** The last two refreshes failed: what is shown may be behind. */
  stale: boolean;
  /** Set for `PULSE_MS` after each newly accepted price, never on a load or a repeat. */
  pulse: PricePulse | null;
  /** The signed-in viewer's confirmed standing; null for a guest, the seller, a viewer who
   * has not bid, while a newer bid is being checked, and while the check cannot be read. */
  standing: BidStanding | null;
  /** False while a signed-in bidder's standing at the current count is still unknown: not yet
   * read, being read again after a bid, failed, or not found in pages of the viewer's bids
   * that could not all be read consistently. "No bid", absent from every page, is settled.
   * Nobody to read for: true. */
  standingSettled: boolean;
  /** After a bid request with an unknown outcome: reads the listing, its history and then
   * the viewer's bids afresh, never joining a read already in flight, and says whether
   * another attempt may be offered. Makes no bid. Calls during one recovery share it. */
  recoverBid: () => Promise<BidRecovery>;
  /** Whether a recovery's `clear` still holds for this viewer and the auction as it stands
   * now; false for any other status, or once the count, account, listing or close moved. */
  canBidAfter: (recovery: BidRecovery) => boolean;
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
  const reads = useRef<Reads | null>(null);
  const clock = useServerClock(initialListing, setNowMs);
  // Which viewer and listing the last standing read failed or was incomplete for: that
  // standing is unknown, and retried.
  const [standingFailedFor, setStandingFailedFor] = useState<string | null>(null);
  const standingKey = `${viewerId} ${listingId}`;
  // The auction as it stands when a standing read starts (see standingFromMyBids).
  const seenPosition = useRef<AuctionPosition>(listing);
  useEffect(() => {
    seenPosition.current = listing;
  }, [listing]);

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
      const seen = seenPosition.current;
      // A bid seen meanwhile has already asked for the read that follows this one.
      const stillWanted = () => active && samePosition(seenPosition.current, seen);
      try {
        const search = await findMyBid(listingId, stillWanted);
        if (!active || search.kind === "superseded") return;
        const record = standingFromMyBids(search, viewerId, seen);
        if (record === null) {
          setStandingFailedFor(standingKey);
          return;
        }
        setStandingFailedFor(null);
        dispatch({ type: "standing", record });
      } catch {
        // Unknown, never "no bid": retried, and read again on the next bid or tab return.
        if (active) setStandingFailedFor(standingKey);
      }
    });
    // Also the reserve's read after a bid from the feed, which does not carry it.
    const readFacts = coalesced(async () => {
      try {
        const fresh = await getListing(listingId);
        if (!active) return;
        clock.observe(fresh.server_time);
        dispatch({ type: "facts", listing: fresh });
      } catch {
        // The figures come from the stream; the facts wait for the next interval.
      }
    });
    // Its own requests, so that a read started before the bid request can never answer it.
    async function readForRecovery(): Promise<BidRecovery> {
      if (viewerId === null) return unverified("no_viewer");
      let fresh: ListingDetailOut;
      let history: BidOut[];
      try {
        const [listingRead, historyRead] = await Promise.all([getListing(listingId), getBids(listingId)]);
        [fresh, history] = [listingRead, historyRead.items];
      } catch {
        if (active) setFailedRefreshes((failures) => failures + 1);
        return unverified(active ? "failed" : "superseded");
      }
      if (!active) return unverified("superseded");
      clock.observe(fresh.server_time);
      dispatch({ type: "read", listing: fresh, bids: history });
      setFailedRefreshes(0);
      // Only after the listing read: a bid of theirs counted in it is then on these pages.
      let myBids: MyBidSearch;
      try {
        myBids = await findMyBid(listingId, () => active);
      } catch {
        if (active) setStandingFailedFor(standingKey);
        return unverified(active ? "failed" : "superseded");
      }
      if (!active || myBids.kind === "superseded") return unverified("superseded");
      const record = standingFromMyBids(myBids, viewerId, fresh);
      setStandingFailedFor(record === null ? standingKey : null);
      if (record !== null) dispatch({ type: "standing", record });
      const recovery = decideRecovery(fresh, myBids, viewerId);
      // An event seen meanwhile is newer than both reads.
      const shown = seenPosition.current;
      const movedOn = shown.bid_count > fresh.bid_count || (shown.status === "closed" && fresh.status !== "closed");
      return movedOn && recovery.status !== "closed" ? unverified("moved") : recovery;
    }
    // Its own requests too: a read started before the sign-in cannot stand for the car now.
    async function readFresh(): Promise<Refreshed> {
      try {
        const [fresh, history] = await Promise.all([getListing(listingId), getBids(listingId)]);
        if (active) {
          clock.observe(fresh.server_time);
          dispatch({ type: "read", listing: fresh, bids: history.items });
          setFailedRefreshes(0);
        }
        return { kind: "listing", listing: fresh };
      } catch (error) {
        if (problemOf(error).status === 404) return { kind: "missing" };
        if (active) setFailedRefreshes((failures) => failures + 1);
        return { kind: "failed" };
      }
    }
    let recovering: Promise<BidRecovery> | null = null;
    reads.current = {
      refresh: async () => {
        await Promise.all([readPublic(), readStanding()]);
      },
      readFresh,
      checkStanding: readStanding,
      refreshFacts: readFacts,
      recoverBid: () => {
        recovering ??= readForRecovery().finally(() => {
          recovering = null;
        });
        return recovering;
      },
    };
    return () => {
      active = false;
      reads.current = null;
    };
  }, [listingId, viewerId, standingKey, clock]);

  const refresh = useCallback(async () => {
    await reads.current?.refresh();
  }, []);
  const refreshFacts = useCallback(async () => {
    await reads.current?.refreshFacts();
  }, []);
  const checkStanding = useCallback(async () => {
    await reads.current?.checkStanding();
  }, []);
  const readFresh = useCallback(
    (): Promise<Refreshed> => reads.current?.readFresh() ?? Promise.resolve({ kind: "failed" }),
    [],
  );
  const recoverBid = useCallback(
    (): Promise<BidRecovery> => reads.current?.recoverBid() ?? Promise.resolve(unverified("superseded")),
    [],
  );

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

  // The poll above covers a failed stream; a healthy one still carries no badge or document.
  useEffect(() => {
    if (connection !== "live") return;
    const refresher = setInterval(() => void reads.current?.refreshFacts(), FACTS_REFRESH_MS);
    return () => clearInterval(refresher);
  }, [connection]);

  // Until a listing read has seen the latest bid, "not met" may be out of date; "met" cannot be.
  const reserveCheckDue =
    isLive && listing.has_reserve && listing.reserve_met !== true && state.reserveReadAt < listing.bid_count;
  useEffect(() => {
    if (reserveCheckDue) void refreshFacts();
  }, [reserveCheckDue, listing.bid_count, refreshFacts]);
  useRetryWhileDue(reserveCheckDue, refreshFacts);

  const standingCheckDue = needsStandingCheck(state.standing, listing, viewerId);
  useEffect(() => {
    if (standingCheckDue) void checkStanding();
  }, [standingCheckDue, listing.bid_count, listing.status, viewerId, checkStanding]);
  useRetryWhileDue(standingCheckDue && standingFailedFor === standingKey, checkStanding);

  const endsAtMs = listing.ends_at === null ? null : Date.parse(listing.ends_at);
  const hasEnded = isLive && endsAtMs !== null && nowMs >= endsAtMs;
  // Past the deadline with no closing event, or closed with no full read yet: either way the
  // winner and the last rows are still to be read, and once closed no poll runs.
  useRetryWhileDue(hasEnded || (listing.status === "closed" && !state.closureRead), refresh);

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
  const canBidAfter = useCallback(
    (recovery: BidRecovery) => allowsNewAttempt(recovery, listing, viewerId, hasEnded),
    [listing, viewerId, hasEnded],
  );

  return {
    listing,
    bids,
    nowMs,
    hasEnded,
    refresh,
    readFresh,
    applyBid,
    connection,
    stale: failedRefreshes >= STALE_AFTER_FAILURES,
    pulse,
    standing: confirmedStanding(state.standing, listing, viewerId),
    standingSettled: isStandingSettled(state.standing, listing, viewerId),
    recoverBid,
    canBidAfter,
  };
}

interface Reads {
  refresh: () => Promise<void>;
  readFresh: () => Promise<Refreshed>;
  checkStanding: () => Promise<void>;
  refreshFacts: () => Promise<void>;
  recoverBid: () => Promise<BidRecovery>;
}

function samePosition(a: AuctionPosition, b: AuctionPosition): boolean {
  return a.id === b.id && a.bid_count === b.bid_count && a.status === b.status;
}

/** While `due`, calls `retry` after each of `RECOVERY_DELAYS_MS` in turn, until it is no
 * longer due or the delays run out. A hidden tab waits until it is shown again. */
export function useRetryWhileDue(due: boolean, retry: () => Promise<void>): void {
  useEffect(() => {
    if (!due) return;
    let attempts = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function attempt() {
      attempts += 1;
      await retry();
      if (!stopped) scheduleNext();
    }
    function onVisibilityChange() {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void attempt();
    }
    function scheduleNext() {
      if (attempts >= RECOVERY_DELAYS_MS.length) return;
      timer = setTimeout(() => {
        if (document.visibilityState === "visible") void attempt();
        else document.addEventListener("visibilitychange", onVisibilityChange);
      }, RECOVERY_DELAYS_MS[attempts]);
    }

    scheduleNext();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [due, retry]);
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
