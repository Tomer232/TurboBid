import { isMatchFactsV1, type ListingLiveEvent, type MatchFactsV1 } from "@/lib/live/events";

/** The new-listing announcements of one tab (056 Demo H, ADR 015): which first publications
 * this tab has seen, which are still worth listing under "Just listed", and what the banner
 * shows. Pure data and transitions; the provider owns the feed, the clock and storage. */

/** NEW-2: All by default. Matches only needs I's watch; Mute silences banners, not the list. */
export type AnnouncementMode = "all" | "matches" | "mute";

/** What I's one-question watch must provide (ADR 015 "Watch"): a check of match facts v1. */
export interface ListingWatch {
  matches(facts: MatchFactsV1): boolean;
}

export const BANNER_VISIBLE_MS = 8_000;
/** Publications this close to the banner's first one join it as a count. */
export const GROUP_WINDOW_MS = 5_000;
export const RECENT_RETENTION_MS = 30 * 60_000;
/** Bounds what the tab keeps; the feed retains 30 minutes, far fewer than this. */
export const MAX_REMEMBERED_LISTINGS = 200;

export interface RecentEntry {
  event: ListingLiveEvent;
  /** When this tab first learned of it, by the tab's clock. */
  seenAt: number;
}

export interface Banner {
  /** Newest last. More than one is shown as a count. */
  listingIds: string[];
  openedAt: number;
  /** Restarts the 8 s on each publication that joins. */
  updatedAt: number;
  /** A catch-up after a reconnect, the hidden tab or a protected action: never grouped into. */
  summary: boolean;
}

export interface AnnouncementState {
  mode: AnnouncementMode;
  /** Newest first: still live, under 30 minutes old, not closed by the visitor. */
  entries: RecentEntry[];
  /** Listing ID -> first seen. Deduplicates every source: stream, replay, recent list, poll. */
  seen: Record<string, number>;
  /** Entries the visitor closed. */
  closed: string[];
  /** The newest cursor known, for incremental reads while the stream is down. */
  cursor: string | null;
  banner: Banner | null;
  /** Announcements waiting while a protected action runs, released as one summary. */
  held: string[];
  holding: boolean;
}

export const INITIAL_STATE: AnnouncementState = {
  mode: "all",
  entries: [],
  seen: {},
  closed: [],
  cursor: null,
  banner: null,
  held: [],
  holding: false,
};

/** Whether a new publication may raise a banner in this mode. Matches only without a watch
 * behaves as All; a projection this client cannot read never counts as a match. */
export function passesFilter(
  event: ListingLiveEvent,
  mode: AnnouncementMode,
  watch: ListingWatch | null,
): boolean {
  if (mode === "mute") return false;
  if (mode === "all" || watch === null) return true;
  return isMatchFactsV1(event.match) && watch.matches(event.match);
}

/** Whether a new publication may raise a banner in the tab's current mode. */
export type Wanted = (event: ListingLiveEvent, mode: AnnouncementMode) => boolean;

export type AnnouncementAction =
  /** Publications newer than the tab's cursor: the stream, or a poll since the cursor. */
  | { type: "published"; events: ListingLiveEvent[]; now: number; wanted: Wanted }
  /** A read of the recent list. `catchUp` summarises unseen entries; otherwise they are old. */
  | {
      type: "recovered";
      items: ListingLiveEvent[];
      cursor: string;
      now: number;
      catchUp: boolean;
      wanted: Wanted;
    }
  | { type: "dismissBanner" }
  | { type: "closeEntry"; listingId: string }
  /** The listing stays under Just listed but raises no banner (the seller's own success). */
  | { type: "silence"; listingId: string }
  | { type: "setMode"; mode: AnnouncementMode }
  | { type: "hold"; holding: boolean; now: number }
  /** Drops entries past 30 minutes or past their auction's end, by the server's clock. */
  | { type: "expire"; now: number; serverNow: number }
  /** Another person now uses this tab: nothing of the last one's choices stays. */
  | { type: "accountChanged" }
  | { type: "restored"; saved: SavedAnnouncements };

export function announcementsReducer(
  state: AnnouncementState,
  action: AnnouncementAction,
): AnnouncementState {
  switch (action.type) {
    case "published": {
      const fresh = unseen(state, action.events);
      const next = remember(state, action.events, action.now, action.events.at(-1)?.cursor ?? state.cursor);
      return announce(next, wantedIds(fresh, action.wanted, state.mode), action.now, false);
    }
    case "recovered": {
      const fresh = unseen(state, action.items);
      const next = remember(state, action.items, action.now, action.cursor);
      if (!action.catchUp) return next;
      return announce(next, wantedIds(fresh, action.wanted, state.mode), action.now, true);
    }
    case "dismissBanner":
      return { ...state, banner: null };
    case "closeEntry":
      return {
        ...state,
        entries: state.entries.filter((entry) => entry.event.listing_id !== action.listingId),
        closed: [...state.closed, action.listingId].slice(-MAX_REMEMBERED_LISTINGS),
        banner: withoutListing(state.banner, action.listingId),
      };
    case "silence":
      return {
        ...state,
        banner: withoutListing(state.banner, action.listingId),
        held: state.held.filter((id) => id !== action.listingId),
      };
    case "setMode":
      return { ...state, mode: action.mode, banner: action.mode === "mute" ? null : state.banner };
    case "hold":
      return action.holding ? startHolding(state) : releaseHeld(state, action.now);
    case "expire":
      return expire(state, action.now, action.serverNow);
    case "accountChanged":
      // Entries the last person closed come back with the next read of the recent list.
      return { ...state, mode: "all", closed: [], banner: null, held: [] };
    case "restored":
      return { ...state, ...action.saved };
  }
}

function unseen(state: AnnouncementState, events: ListingLiveEvent[]): ListingLiveEvent[] {
  const fresh = new Map<string, ListingLiveEvent>();
  for (const event of events) {
    if (!(event.listing_id in state.seen)) fresh.set(event.listing_id, event);
  }
  return [...fresh.values()];
}

function wantedIds(events: ListingLiveEvent[], wanted: Wanted, mode: AnnouncementMode): string[] {
  return events.filter((event) => wanted(event, mode)).map((event) => event.listing_id);
}

/** Lists every still-recent publication not yet listed or closed, and marks all as seen. */
function remember(
  state: AnnouncementState,
  events: ListingLiveEvent[],
  now: number,
  cursor: string | null,
): AnnouncementState {
  const seen = { ...state.seen };
  const listed = new Set(state.entries.map((entry) => entry.event.listing_id));
  const added: RecentEntry[] = [];
  for (const event of events) {
    const id = event.listing_id;
    seen[id] ??= now;
    const recent = now - seen[id] < RECENT_RETENTION_MS;
    if (recent && !listed.has(id) && !state.closed.includes(id)) {
      added.push({ event, seenAt: seen[id] });
      listed.add(id);
    }
  }
  return {
    ...state,
    seen: newestOnly(seen),
    entries: [...added, ...state.entries].sort(newestFirst).slice(0, MAX_REMEMBERED_LISTINGS),
    cursor,
  };
}

function newestFirst(a: RecentEntry, b: RecentEntry): number {
  return Date.parse(b.event.committed_at) - Date.parse(a.event.committed_at);
}

function newestOnly(seen: Record<string, number>): Record<string, number> {
  const ids = Object.keys(seen);
  if (ids.length <= MAX_REMEMBERED_LISTINGS) return seen;
  const kept = ids.sort((a, b) => seen[b] - seen[a]).slice(0, MAX_REMEMBERED_LISTINGS);
  return Object.fromEntries(kept.map((id) => [id, seen[id]]));
}

function announce(
  state: AnnouncementState,
  listingIds: string[],
  now: number,
  summary: boolean,
): AnnouncementState {
  const ids = listingIds.filter((id) => !state.closed.includes(id));
  if (ids.length === 0) return state;
  if (state.holding) return { ...state, held: [...state.held, ...ids] };
  const banner = state.banner;
  const joins = banner !== null && !banner.summary && !summary && now - banner.openedAt <= GROUP_WINDOW_MS;
  if (joins) {
    return { ...state, banner: { ...banner, listingIds: [...banner.listingIds, ...ids], updatedAt: now } };
  }
  return { ...state, banner: { listingIds: ids, openedAt: now, updatedAt: now, summary } };
}

function startHolding(state: AnnouncementState): AnnouncementState {
  // A banner must never cover a confirmation, an upload or the keyboard: it waits too.
  const waiting = state.banner?.listingIds ?? [];
  return { ...state, holding: true, banner: null, held: [...state.held, ...waiting] };
}

function releaseHeld(state: AnnouncementState, now: number): AnnouncementState {
  const listed = new Set(state.entries.map((entry) => entry.event.listing_id));
  const ids = [...new Set(state.held)].filter((id) => listed.has(id));
  const released = { ...state, holding: false, held: [] };
  if (ids.length === 0 || state.mode === "mute") return released;
  return { ...released, banner: { listingIds: ids, openedAt: now, updatedAt: now, summary: true } };
}

function expire(state: AnnouncementState, now: number, serverNow: number): AnnouncementState {
  const entries = state.entries.filter(
    (entry) => now - entry.seenAt < RECENT_RETENTION_MS && Date.parse(entry.event.ends_at) > serverNow,
  );
  if (entries.length === state.entries.length) return state;
  const listed = new Set(entries.map((entry) => entry.event.listing_id));
  const banner = state.banner && { ...state.banner, listingIds: state.banner.listingIds.filter((id) => listed.has(id)) };
  return {
    ...state,
    entries,
    banner: banner && banner.listingIds.length > 0 ? banner : null,
    held: state.held.filter((id) => listed.has(id)),
  };
}

function withoutListing(banner: Banner | null, listingId: string): Banner | null {
  if (banner === null) return null;
  const listingIds = banner.listingIds.filter((id) => id !== listingId);
  return listingIds.length > 0 ? { ...banner, listingIds } : null;
}

/** NEW-4: the only things kept for the tab: cursor, mode and listing IDs. */
export interface SavedAnnouncements {
  mode: AnnouncementMode;
  seen: Record<string, number>;
  closed: string[];
  cursor: string | null;
}

export const STORAGE_KEY = "turbobid.announcements.v1";

export function saveAnnouncements(storage: Storage, state: AnnouncementState): void {
  const saved: SavedAnnouncements = {
    mode: state.mode,
    seen: state.seen,
    closed: state.closed,
    cursor: state.cursor,
  };
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Storage full or blocked: the tab still works, it only forgets on reload.
  }
}

/** The tab's saved state, or null on a first visit or anything unreadable. */
export function readSavedAnnouncements(storage: Storage): SavedAnnouncements | null {
  let value: unknown;
  try {
    value = JSON.parse(storage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const saved = value as Partial<SavedAnnouncements>;
  const valid =
    (saved.mode === "all" || saved.mode === "matches" || saved.mode === "mute") &&
    isTimestampRecord(saved.seen) &&
    Array.isArray(saved.closed) &&
    saved.closed.every((id) => typeof id === "string") &&
    (saved.cursor === null || typeof saved.cursor === "string");
  return valid ? (saved as SavedAnnouncements) : null;
}

function isTimestampRecord(value: unknown): value is Record<string, number> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((seenAt) => Number.isFinite(seenAt))
  );
}
