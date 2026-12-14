"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getListings } from "@/lib/api/listing-browser";
import type { ListingPage, Problem } from "@/lib/api/types";
import { pageQuery } from "@/lib/browse-query";

/** 056G G3a: the home page's public lists (the rank and ending rows, the list's first page),
 * each kept by its query across visits in this tab. Back shows the page the router cached when
 * the buyer left, which can still hold a car removed since. On that return, and whenever the tab
 * becomes visible or the device comes back online, the lists on show are read again through the
 * same public reads the server made, all in one round, together with every later page the list
 * has loaded. The newest read of a list wins: a read older than the one shown, a failed round or
 * a later Back to the cached page never brings back a car a newer read left out. */

interface StoredPage {
  page: ListingPage;
  /** The server's time when it read this page. An empty page carries none, so it is given the
   * newest time known when it was read. */
  readAt: number;
}

const newestPages = new Map<string, StoredPage>();
/** How many mounted lists show each query. */
const shownQueries = new Map<string, number>();
const subscribers = new Set<() => void>();
/** Counts every change to the kept pages, so a list of several pages can tell it is out of date. */
let version = 0;
/** The server's pages already offered to the kept lists, which decided between them. */
const offeredSnapshots = new WeakSet<ListingPage>();
let roundScheduled = false;
let roundRunning = false;
let roundAgain = false;
/** How many rounds have sent their reads in this tab. */
let roundsBegun = 0;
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
  version += 1;
  for (const subscriber of subscribers) subscriber();
}

/** Whether a page read at `readAt` replaces `stored`. At the same time the stored page stays,
 * unless `winsTie`: the browser's own read follows anything the server rendered at that time. */
function isNewer(readAt: number, winsTie: boolean, stored: StoredPage | undefined): boolean {
  if (!stored) return true;
  return readAt > stored.readAt || (readAt === stored.readAt && winsTie);
}

function keepIfNewer(query: string, page: ListingPage, readAt: number, winsTie: boolean): boolean {
  if (!isNewer(readAt, winsTie, newestPages.get(query))) return false;
  newestPages.set(query, { page, readAt });
  return true;
}

/** Keeps the browser's read of `query`. An empty page takes the newest time of the reads made
 * with it, or of the page it answers, and as the later read it replaces that page. */
function keepBrowserRead(query: string, page: ListingPage, readWith: number): boolean {
  const readAt = page.items.length > 0 ? serverTimeOf(page) : Math.max(readWith, newestPages.get(query)?.readAt ?? -Infinity);
  return keepIfNewer(query, page, readAt, true);
}

/** The server's page as a candidate for `query`. A page brought back by Back can be older than
 * any kept read, so when empty it gives way to them; an empty page the server has just rendered
 * replaces what was kept. */
function snapshotCandidate(query: string, snapshot: ListingPage): { readAt: number; winsTie: boolean } {
  if (snapshot.items.length > 0) return { readAt: serverTimeOf(snapshot), winsTie: false };
  if (returnedTo === currentPlace()) return { readAt: -Infinity, winsTie: false };
  return { readAt: newestPages.get(query)?.readAt ?? -Infinity, winsTie: true };
}

async function readShownLists(): Promise<void> {
  const queries = [...shownQueries.keys()];
  try {
    const pages = await Promise.all(queries.map((query) => getListings(new URLSearchParams(query))));
    const roundTime = Math.max(...pages.map(serverTimeOf));
    const changed = queries.map((query, index) => keepBrowserRead(query, pages[index], roundTime));
    if (changed.some(Boolean)) notify();
  } catch {
    // A failed round keeps what shows; the next return, visibility return or reconnect reads again.
  }
}

/** Reads every list on show once. Asks made in the same task share one round; an ask during a
 * round runs one more round after it, since the server may have changed after the first began. */
export function refreshShownLists(): void {
  if (roundScheduled) return;
  if (roundRunning) {
    roundAgain = true;
    return;
  }
  roundScheduled = true;
  queueMicrotask(async () => {
    roundScheduled = false;
    roundRunning = true;
    roundsBegun += 1;
    await readShownLists();
    roundRunning = false;
    if (roundAgain) {
      roundAgain = false;
      refreshShownLists();
    }
  });
}

/** A mark for `refreshShownListsAfter`: the rounds begun so far. */
export function listRoundsBegun(): number {
  return roundsBegun;
}

/** Reads every list on show unless a round has begun since `listRoundsBegun` returned `mark`.
 * Such a round sent its reads after the moment the caller marked, so it already holds whatever
 * the server had committed by then: the live feed's start and a Back's catch-up share it. */
export function refreshShownListsAfter(mark: number): void {
  if (roundsBegun > mark) return;
  refreshShownLists();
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
    if (!("code" in snapshot)) {
      const { readAt, winsTie } = snapshotCandidate(query, snapshot);
      offeredSnapshots.add(snapshot);
      if (keepIfNewer(query, snapshot, readAt, winsTie)) notify();
    }
    const hide = showQuery(query);
    // Every list of the returned page has counted itself in by now, so the return is handled.
    queueMicrotask(() => {
      if (returnedTo === currentPlace()) returnedTo = null;
    });
    return hide;
  }, [query, snapshot]);

  if (!stored) return snapshot;
  if ("code" in snapshot || offeredSnapshots.has(snapshot)) return stored.page;
  const { readAt, winsTie } = snapshotCandidate(query, snapshot);
  return isNewer(readAt, winsTie, stored) ? snapshot : stored.page;
}

/** HM-7: keeps the browser's read of a later page of a list as it loads. */
export function keepNextPage(query: string, page: ListingPage): void {
  if (keepBrowserRead(query, page, -Infinity)) notify();
}

/** The newest reads of pages 2 to `depth` of the list `listQuery`, each kept by `keepNextPage`
 * and counted as on show, so that every round reads them again with the rest. */
export function useLaterPages(listQuery: string, depth: number): ListingPage[] {
  useSyncExternalStore(subscribe, () => version, () => 0);

  useEffect(() => {
    const hides = laterPageQueries(listQuery, depth).map(showQuery);
    return () => hides.forEach((hide) => hide());
  }, [listQuery, depth]);

  return laterPageQueries(listQuery, depth).flatMap((query) => newestPages.get(query)?.page ?? []);
}

function laterPageQueries(listQuery: string, depth: number): string[] {
  return Array.from({ length: depth - 1 }, (_, index) => pageQuery(new URLSearchParams(listQuery), index + 2).toString());
}
