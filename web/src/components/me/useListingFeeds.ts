"use client";

import { useEffect, useRef, useState } from "react";
import type { ListingEvent } from "@/lib/live/events";
import { liveFeed, type FeedStatus, type RecoveryReason } from "@/lib/live/feed";

export interface ListingFeedsListener {
  onEvents(events: ListingEvent[]): void;
  onRecover(reason: RecoveryReason): void;
}

/** 056 Demo G: follows these listings on the tab's one live feed and returns its status.
 * Only listings that join or leave the set subscribe or unsubscribe, so a listing that stays
 * is not asked to recover again. An empty set leaves the feed and reports `idle`. */
export function useListingFeeds(listingIds: string[], listener: ListingFeedsListener): FeedStatus {
  const [status, setStatus] = useState<FeedStatus>("idle");
  const latestListener = useRef(listener);
  const subscriptions = useRef(new Map<string, () => void>());
  const watchedKey = [...new Set(listingIds)].sort().join(" ");

  useEffect(() => {
    latestListener.current = listener;
  });

  useEffect(() => {
    const watched = new Set(watchedKey === "" ? [] : watchedKey.split(" "));
    for (const [listingId, unsubscribe] of subscriptions.current) {
      if (watched.has(listingId)) continue;
      unsubscribe();
      subscriptions.current.delete(listingId);
    }
    for (const listingId of watched) {
      if (subscriptions.current.has(listingId)) continue;
      const unsubscribe = liveFeed().subscribe(listingId, {
        onEvents: (events) => latestListener.current.onEvents(events),
        onRecover: (reason) => latestListener.current.onRecover(reason),
        onStatus: setStatus,
      });
      subscriptions.current.set(listingId, unsubscribe);
    }
  }, [watchedKey]);

  useEffect(() => {
    const current = subscriptions.current;
    return () => {
      for (const unsubscribe of current.values()) unsubscribe();
      current.clear();
    };
  }, []);

  return watchedKey === "" ? "idle" : status;
}
