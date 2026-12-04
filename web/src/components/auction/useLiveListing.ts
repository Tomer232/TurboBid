"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getBids, getListing } from "@/lib/api/listing-browser";
import type { BidOut, BidPlacedOut, ListingDetailOut } from "@/lib/api/types";

const POLL_INTERVAL_MS = 5_000;
const TICK_MS = 1_000;

/** B-7.a, B-7.b: the listing and its bids kept current while the auction runs, and the
 * server's clock to count down with. */
export function useLiveListing(initialListing: ListingDetailOut, initialBids: BidOut[]) {
  const [listing, setListing] = useState(initialListing);
  const [bids, setBids] = useState(initialBids);
  // The first render shows the time left as of the server's answer, on the server and in
  // the browser alike; the device clock only measures how much time has passed since.
  const [nowMs, setNowMs] = useState(() => Date.parse(initialListing.server_time));
  const serverMinusDeviceMs = useRef(0);
  const listingId = initialListing.id;

  const refresh = useCallback(async () => {
    try {
      const [fresh, history] = await Promise.all([getListing(listingId), getBids(listingId)]);
      serverMinusDeviceMs.current = Date.parse(fresh.server_time) - Date.now();
      setListing(fresh);
      setBids(history.items);
      setNowMs(Date.parse(fresh.server_time));
    } catch {
      // A missed refresh keeps what is on screen; the next one tries again.
    }
  }, [listingId]);

  useEffect(() => {
    serverMinusDeviceMs.current = Date.parse(initialListing.server_time) - Date.now();
    const ticker = setInterval(() => setNowMs(Date.now() + serverMinusDeviceMs.current), TICK_MS);
    return () => clearInterval(ticker);
  }, [initialListing.server_time]);

  const isLive = listing.status === "live";
  useEffect(() => {
    if (!isLive) return;
    let poller: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      poller ??= setInterval(refresh, POLL_INTERVAL_MS);
    };
    const stop = () => {
      clearInterval(poller);
      poller = undefined;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refresh();
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isLive, refresh]);

  /** An accepted bid's new numbers, shown before the next refresh brings the history. */
  const applyBid = useCallback((placed: BidPlacedOut) => {
    setListing((current) => ({
      ...current,
      current_price: placed.current_price,
      minimum_bid: placed.minimum_bid,
      bid_count: placed.bid_count,
    }));
  }, []);

  return { listing, bids, nowMs, refresh, applyBid };
}
