import { POLL_INTERVAL_MS, PULSE_MS } from "@/components/auction/useLiveListing";
import { listRoundsBegun, refreshShownLists, refreshShownListsAfter } from "@/components/home/home-inventory";
import type { ListingOut } from "@/lib/api/types";
import {
  applyFeedEvents,
  applyListingSnapshot,
  liveAuction,
  pulsePrice,
  type LiveAuction,
} from "@/lib/live/auction-state";
import { liveFeed, type FeedStatus, type RecoveryReason } from "@/lib/live/feed";
import type { ListingEvent } from "@/lib/live/events";

/** 056 Demo G: the auction figures of every listing card on show, kept current from the tab's
 * one live feed. A car shown twice (in the masthead and a row, say) has one entry, so both
 * show the same price, pulse together and are announced once.
 *
 * - Events move the figures and pulse the price. A list read moves them silently: it is the
 *   server's render, a Back to the cached page or a catch-up, none of them a new bid. Only the
 *   5 s fallback poll, while the feed is down, pulses a price it brings.
 * - Once the feed stands at a cursor, the lists are read once more: a bid accepted between the
 *   server's render and the feed's `ready` brings no event. A round begun after that moment,
 *   such as a Back's catch-up, already holds it and is not repeated.
 * - Whenever the stream is down and the tab visible, the lists are read every 5 s, even before
 *   the feed was ever live.
 * - Recovery and the fallback poll read the page's public lists again, all in one round
 *   (home-inventory): never a read per card and never a search. Only the home page's lists
 *   are read, so a card elsewhere follows the feed's events but no recovery.
 * - A car that comes on show while the feed is live was drawn from a list read the feed may
 *   have overtaken: a bid or closure in between was delivered before the car subscribed. The
 *   feed's latest events for it are merged silently on subscribe; those the read already
 *   holds change nothing.
 * - Nothing reorders or removes a card: the lists decide which cars show and where. */

export interface LiveCard {
  listing: ListingOut;
  /** Set for `PULSE_MS` after a newly accepted price; a new `key` retargets. */
  pulse: { price: number; key: number } | null;
  /** The latest pulsed price, for the polite announcement. Null until a bid arrives. */
  announcedPrice: number | null;
  /** The holder that announces this car, so a car shown twice is spoken once. */
  announcer: symbol | null;
}

interface Entry {
  auction: LiveAuction<ListingOut>;
  card: LiveCard;
  holders: Set<symbol>;
  /** Announcing holders in the order they came; the first one speaks. */
  announcers: symbol[];
  createdAt: number;
  stopListening: () => void;
  pulseTimer: ReturnType<typeof setTimeout> | undefined;
}

const entries = new Map<string, Entry>();
const subscribers = new Set<() => void>();
/** Starts at 1 so a client render can tell itself from the server's, which has no entries. */
let version = 1;
let pulseCount = 0;
let feedStatus: FeedStatus = "idle";
/** `listRoundsBegun()` when the feed last became live. */
let roundsBegunWhenLive = 0;
let poller: ReturnType<typeof setInterval> | undefined;

function notify(): void {
  version += 1;
  for (const subscriber of subscribers) subscriber();
}

export function subscribeToCards(onChange: () => void): () => void {
  subscribers.add(onChange);
  return () => subscribers.delete(onChange);
}

export function cardsVersion(): number {
  return version;
}

/** What a card shows for `listing`: the server's snapshot merged with what the tab has heard
 * since. Pure, so a render can call it. */
export function liveCardOf(listing: ListingOut): LiveCard {
  const entry = entries.get(listing.id);
  if (!entry) return { listing, pulse: null, announcedPrice: null, announcer: null };
  const merged = applyListingSnapshot(entry.auction, listing).listing;
  return merged === entry.card.listing ? entry.card : { ...entry.card, listing: merged };
}

/** Starts keeping `listing` current for `holder` and offers its snapshot. Returns the release. */
export function holdCard(listing: ListingOut, holder: symbol, announces: boolean): () => void {
  const entry = entries.get(listing.id) ?? openEntry(listing);
  entry.holders.add(holder);
  if (announces) entry.announcers.push(holder);
  offerSnapshot(entry, listing);
  updateCard(entry, {});
  return () => release(entry, listing.id, holder);
}

function openEntry(listing: ListingOut): Entry {
  const auction = liveAuction(listing, []);
  const entry: Entry = {
    auction,
    card: { listing, pulse: null, announcedPrice: null, announcer: null },
    holders: new Set(),
    announcers: [],
    createdAt: Date.now(),
    stopListening: () => {},
    pulseTimer: undefined,
  };
  entries.set(listing.id, entry);
  // A closed auction never changes again.
  if (listing.status === "live") {
    entry.stopListening = liveFeed().subscribe(listing.id, {
      onEvents: (events) => receiveEvents(entry, events),
      onEarlierEvents: (events) => setAuction(entry, applyFeedEvents(entry.auction, events), null),
      onRecover: recover,
      onStatus: setFeedStatus,
    });
  }
  return entry;
}

function release(entry: Entry, listingId: string, holder: symbol): void {
  entry.holders.delete(holder);
  entry.announcers = entry.announcers.filter((announcer) => announcer !== holder);
  updateCard(entry, {});
  // A card that remounts in the same commit (a new key, a page that re-renders) takes the
  // entry back before this runs, so its figures and its subscription survive.
  queueMicrotask(() => {
    if (entry.holders.size > 0 || entries.get(listingId) !== entry) return;
    entry.stopListening();
    clearTimeout(entry.pulseTimer);
    entries.delete(listingId);
    syncPoller();
  });
}

function offerSnapshot(entry: Entry, listing: ListingOut): void {
  if (listing === entry.card.listing) return;
  const next = applyListingSnapshot(entry.auction, listing);
  const pollPulses = poller !== undefined && Date.now() - entry.createdAt >= POLL_INTERVAL_MS;
  setAuction(entry, next, pollPulses ? pulsePrice(entry.auction, next) : null);
}

function receiveEvents(entry: Entry, events: readonly ListingEvent[]): void {
  const next = applyFeedEvents(entry.auction, events);
  setAuction(entry, next, pulsePrice(entry.auction, next));
}

function setAuction(entry: Entry, next: LiveAuction<ListingOut>, pulsedPrice: number | null): void {
  if (next === entry.auction) return;
  entry.auction = next;
  if (pulsedPrice === null) {
    updateCard(entry, { listing: next.listing });
    return;
  }
  pulseCount += 1;
  const key = pulseCount;
  clearTimeout(entry.pulseTimer);
  entry.pulseTimer = setTimeout(() => {
    if (entry.card.pulse?.key === key) updateCard(entry, { pulse: null });
  }, PULSE_MS);
  updateCard(entry, { listing: next.listing, pulse: { price: pulsedPrice, key }, announcedPrice: pulsedPrice });
}

function updateCard(entry: Entry, changes: Partial<LiveCard>): void {
  const announcer = entry.announcers[0] ?? null;
  const card = { ...entry.card, ...changes, announcer };
  const changed = (Object.keys(card) as (keyof LiveCard)[]).some((field) => card[field] !== entry.card[field]);
  if (!changed) return;
  entry.card = card;
  notify();
}

/** `start` comes when the feed reaches its cursor, or at once for a car subscribed while it is
 * live. From the feed's `ready` on, events bring every bid, so one round begun after it closes
 * the gap. A car that comes on show later is drawn from such a round's lists, or from a read
 * sent while the feed was live, so its start reads nothing more: a Back's catch-up and the
 * car that fills a removed car's place cost no second round. A reset or a return to the tab
 * always reads once more. */
function recover(reason: RecoveryReason): void {
  if (reason === "start") refreshShownListsAfter(roundsBegunWhenLive);
  else refreshShownLists();
}

function setFeedStatus(status: FeedStatus): void {
  if (status === "live" && feedStatus !== "live") roundsBegunWhenLive = listRoundsBegun();
  feedStatus = status;
  syncPoller();
}

/** One poller for every card, while the stream is down and the tab visible (the feed says
 * `paused` while hidden). */
function syncPoller(): void {
  const shouldPoll = feedStatus === "reconnecting" && entries.size > 0;
  if (shouldPoll && poller === undefined) {
    poller = setInterval(refreshShownLists, POLL_INTERVAL_MS);
  } else if (!shouldPoll && poller !== undefined) {
    clearInterval(poller);
    poller = undefined;
  }
}
