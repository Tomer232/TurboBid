"use client";

import { useEffect, useSyncExternalStore } from "react";

// 061F U5.4a (G-7): the sell chat opens inside the home page, at the auctions' own address, so
// the site links cannot tell selling from browsing by the path. The header sits outside the
// conversation's provider, so the home page tells it through this small store.
let selling = false;
const listeners = new Set<() => void>();

function setSelling(value: boolean): void {
  if (selling === value) return;
  selling = value;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Marks the sell chat open while `active` is true; closing it or unmounting clears the mark. */
export function useMarkSelling(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    setSelling(true);
    return () => setSelling(false);
  }, [active]);
}

/** Whether the home page's sell chat is open. */
export function useSelling(): boolean {
  return useSyncExternalStore(subscribe, () => selling, () => false);
}
