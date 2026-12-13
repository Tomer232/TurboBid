"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getListings } from "@/lib/api/listing-browser";
import type { ListingPage, Problem } from "@/lib/api/types";

/** 056G G3a: the home page's public lists (the rank and ending rows, the list's first page),
 * each kept by its query across visits in this tab. Back shows the page the router cached when
 * the buyer left, which can still hold a car removed since. On that return, and whenever the tab
 * becomes visible or the device comes back online, the lists on show are read again through the
 * same public reads the server made, all in one round. The newest read of a list wins: a read
 * older than the one shown, a failed round or a later Back to the cached page never brings back
 * a car a newer read left out. */

interface StoredPage {
  page: ListingPage;
  /** The server's time when it read this page. */
  readAt: number;
}

const newestPages = new Map<string, StoredPage>();
/** How many mounted lists show each query. */
const shownQueries = new Map<string, number>();
const subscribers = new Set<() => void>();
let roundScheduled = false;
let roundRunning = false;
let roundAgain = false;
/** The page the browser's last Back or Forward returned to, until a list there catches up. */
let returnedTo: string | null = null;

function currentPlace(): string {
  return window.location.pathname + window.location.search;
}

/** The server's time on the newest card of `page`, or -Infinity for an empty page. */
function serverTimeOf(page: ListingPage): number {
  return Math.max(...page.items.map((listing) => Date.parse(listing.server_time)));
}

function notify(): void {
  for (const subscriber of subscribers) subscriber();
}

/** Stores `page` for `query` unless the stored one was read later. */
function keepIfNewer(query: string, page: ListingPage, readAt: number): boolean {
  const stored = newestPages.get(query);
  if (stored && stored.readAt > readAt) return false;
  newestPages.set(query, { page, readAt });
  return true;
}

/** An empty page carries no server time; as a fresh answer it replaces what it was asked about. */
function freshReadAt(query: string, page: ListingPage): number {
  return page.items.length > 0 ? serverTimeOf(page) : (newestPages.get(query)?.readAt ?? -Infinity);
}

async function readShownLists(): Promise<void> {
  const queries = [...shownQueries.keys()];
  try {
    const pages = await Promise.all(queries.map((query) => getListings(new URLSearchParams(query))));
    const changed = queries.map((query, index) => keepIfNewer(query, pages[index], freshReadAt(query, pages[index])));
    if (changed.some(Boolean)) notify();
  } catch {
    // A failed round keeps what shows; the next return, visibility return or reconnect reads again.
  }
}

/** Reads every list on show once. Asks made in the same task share one round; an ask during a
 * round runs one more round after it, since the server may have changed after the first began. */
function refreshShownLists(): void {
  if (roundScheduled) return;
  if (roundRunning) {
    roundAgain = true;
    return;
  }
  roundScheduled = true;
  queueMicrotask(async () => {
    roundScheduled = false;
    roundRunning = true;
    await readShownLists();
    roundRunning = false;
    if (roundAgain) {
      roundAgain = false;
      refreshShownLists();
    }
  });
}

function refreshWhenVisible(): void {
  if (!document.hidden && shownQueries.size > 0) refreshShownLists();
}

if (typeof window !== "undefined") {
  // The browser has already moved to the entry it returns to when this fires.
  window.addEventListener("popstate", () => {
    returnedTo = currentPlace();
  });
  // A page restored whole from the browser's back-forward cache sends no popstate.
  window.addEventListener("pageshow", (event) => event.persisted && refreshWhenVisible());
  window.addEventListener("online", refreshWhenVisible);
  document.addEventListener("visibilitychange", refreshWhenVisible);
}

/** Counts `query` as on show, reading the lists again when this mount is a return through the
 * browser's history; a page the server has just rendered is current already. */
function showQuery(query: string): () => void {
  shownQueries.set(query, (shownQueries.get(query) ?? 0) + 1);
  if (returnedTo === currentPlace()) refreshShownLists();
  return () => {
    const count = (shownQueries.get(query) ?? 1) - 1;
    if (count > 0) shownQueries.set(query, count);
    else shownQueries.delete(query);
  };
}

function subscribe(onChange: () => void): () => void {
  subscribers.add(onChange);
  return () => subscribers.delete(onChange);
}

/** The newest known page of the public list `query`: the server's `snapshot`, or a later read
 * of the same list. */
export function useCurrentPage(query: string, snapshot: ListingPage | Problem): ListingPage | Problem {
  const stored = useSyncExternalStore(subscribe, () => newestPages.get(query), () => undefined);

  useEffect(() => {
    if (!("code" in snapshot) && keepIfNewer(query, snapshot, serverTimeOf(snapshot))) notify();
    const hide = showQuery(query);
    // Every list of the returned page has counted itself in by now, so the return is handled.
    queueMicrotask(() => {
      if (returnedTo === currentPlace()) returnedTo = null;
    });
    return hide;
  }, [query, snapshot]);

  if (!stored) return snapshot;
  if ("code" in snapshot) return stored.page;
  return stored.readAt >= serverTimeOf(snapshot) ? stored.page : snapshot;
}
