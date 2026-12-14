import { isMatchFactsV1, type ListingLiveEvent } from "@/lib/live/events";
import { watchAdmits, type TabWatch } from "@/lib/watch/watch";

/** The new-listing announcements of one tab (056 Demo H, ADR 015): which first publications
 * this tab has seen, which are still worth listing under "Just listed", and what the banner
 * shows. Pure data and transitions; the provider owns the feed, the clock and storage. */

/** NEW-2: All by default. Matches only needs I's watch; Mute silences banners, not the list. */
export type AnnouncementMode = "all" | "matches" | "mute";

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
  /** The state's `epoch` when it was listed: a read issued before then cannot remove it. */
  epoch: number;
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
  /** Counts the publications and reads applied, so a read knows what arrived after it began. */
  epoch: number;
  /** 056I: the one-question watch for this visit, or null. Typed criteria only, never words. */
  watch: TabWatch | null;
  /** Counts the people who used this tab: a watch asked for by an earlier one is refused. */
  person: number;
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
  epoch: 0,
  watch: null,
  person: 0,
};

/** Whether a new publication may raise a banner in this mode. Matches only without a watch
 * behaves as All; a projection this client cannot read never counts as a match. 056I: a watch
 * is judged at publication by the opening price, so later bids never retract a banner. */
export function passesFilter(event: ListingLiveEvent, mode: AnnouncementMode, watch: TabWatch | null): boolean {
  if (mode === "mute") return false;
  if (mode === "all" || watch === null) return true;
  return isMatchFactsV1(event.match) && watchAdmits(watch.criteria, event.match, event.opening_price);
}

/** Whether a new publication may raise a banner in the tab's current mode and watch. */
export type Wanted = (event: ListingLiveEvent, mode: AnnouncementMode, watch: TabWatch | null) => boolean;

/**
 * What a read of the recent list does with unseen cars:
 * - `none`: they are history (a new tab's first read, another account's first read).
 * - `summary`: they were missed (a reset, a return to the tab): one summary banner.
 * - `banner`: they are new since the cursor (a poll while the stream is down).
 */
export type ReadAnnouncement = "none" | "summary" | "banner";

export type AnnouncementAction =
  /** Publications from the stream, in commit order. `serverNow` is the service's clock. */
  | { type: "published"; events: ListingLiveEvent[]; now: number; serverNow: number; wanted: Wanted }
  /** A read of the recent list, newest first, up to its high-water `cursor`. */
  | {
      type: "recovered";
      items: ListingLiveEvent[];
      cursor: string;
      now: number;
      serverNow: number;
      announce: ReadAnnouncement;
      /** With `none`: unseen items with a cursor after this one were committed after the feed
       * started, so they are news, not history, and get the banner the stream would give. */
      announceAfter?: string | null;
      /** Every still-live recent publication: listed cars missing from it were deleted or ended. */
      complete: boolean;
      /** The state's `epoch` when the read began. */
      issuedEpoch: number;
      wanted: Wanted;
    }
  | { type: "dismissBanner" }
  | { type: "closeEntry"; listingId: string }
  /** The listing stays under Just listed but raises no banner (the seller's own success). */
  | { type: "silence"; listingId: string }
  | { type: "setMode"; mode: AnnouncementMode }
  /** 056I: the visitor approved a watch's chips; `person` is the state's when they asked. */
  | { type: "watchSet"; watch: TabWatch; person: number }
  | { type: "watchCleared" }
  | { type: "hold"; holding: boolean; now: number }
  /** Drops entries past 30 minutes or past their auction's end, by the server's clock. */
  | { type: "expire"; now: number; serverNow: number }
  /** Another person now uses this tab: nothing of the last one's choices stays. */
  | { type: "accountChanged" }
  /** The tab's public progress from before a reload or a remount. */
  | { type: "progressRestored"; progress: SavedAnnouncements }
  /** The choices this tab's person made before the provider remounted. */
  | { type: "choicesRestored"; choices: PersonalChoices };

export function announcementsReducer(
  state: AnnouncementState,
  action: AnnouncementAction,
): AnnouncementState {
  switch (action.type) {
    case "published": {
      const events = action.events.filter((event) => isCurrent(event, action.serverNow));
      const fresh = unseen(state, events);
      const next = remember(state, events, action.now, action.events.at(-1)?.cursor ?? state.cursor);
      return announce(next, wantedIds(fresh, action.wanted, state), action.now, false);
    }
    case "recovered":
      return recovered(state, action);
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
    case "watchSet":
      // An answer that arrives after a sign-out or an account switch belongs to no one here.
      return action.person === state.person ? { ...state, watch: action.watch, mode: "matches" } : state;
    case "watchCleared":
      return { ...state, watch: null, mode: state.mode === "matches" ? "all" : state.mode };
    case "hold":
      return action.holding ? startHolding(state) : releaseHeld(state, action.now);
    case "expire":
      return expire(state, action.now, action.serverNow);
    case "accountChanged":
      // Entries the last person closed come back with the next read of the recent list.
      return { ...state, mode: "all", closed: [], banner: null, held: [], watch: null, person: state.person + 1 };
    case "progressRestored":
      return {
        ...state,
        seen: newestOnly({ ...action.progress.seen, ...state.seen }),
        cursor: state.cursor ?? action.progress.cursor,
      };
    case "choicesRestored":
      return withChoices(state, action.choices);
  }
}

/** Applies restored choices over whatever was listed or announced meanwhile. */
function withChoices(state: AnnouncementState, choices: PersonalChoices): AnnouncementState {
  const closed = [...new Set([...choices.closed, ...state.closed])].slice(-MAX_REMEMBERED_LISTINGS);
  const narrowed = keepOnly(state, state.entries.filter((entry) => !closed.includes(entry.event.listing_id)));
  return {
    ...narrowed,
    mode: choices.mode,
    closed,
    watch: choices.watch,
    banner: choices.mode === "mute" ? null : narrowed.banner,
  };
}

function recovered(
  state: AnnouncementState,
  action: Extract<AnnouncementAction, { type: "recovered" }>,
): AnnouncementState {
  const items = action.items.filter((event) => isCurrent(event, action.serverNow));
  // Something arrived after this read began: its cursor may be older than the tab's.
  const overtaken = action.issuedEpoch < state.epoch && state.cursor !== null;
  const base = action.complete ? withoutGone(state, items, action.issuedEpoch) : state;
  const fresh = unseen(base, items);
  const next = remember(base, items, action.now, overtaken ? state.cursor : action.cursor);
  if (action.announce === "none") {
    const after = action.announceAfter;
    const news = after == null ? [] : fresh.filter((event) => isAfter(event.cursor, after));
    return news.length === 0 ? next : announce(next, wantedIds(news, action.wanted, state), action.now, false);
  }
  return announce(next, wantedIds(fresh, action.wanted, state), action.now, action.announce === "summary");
}

/** Cursors are decimal positions up to 18 digits: past a double's exact range. */
function isAfter(cursor: string, start: string): boolean {
  return BigInt(cursor) > BigInt(start);
}

/** Still worth listing by the service's clock: the auction runs and it is under 30 minutes
 * old. A replay or a slow read can carry a car that is neither any more. */
function isCurrent(event: ListingLiveEvent, serverNow: number): boolean {
  return (
    Date.parse(event.ends_at) > serverNow && serverNow - Date.parse(event.committed_at) < RECENT_RETENTION_MS
  );
}

/** ADR 015: a car the whole recent list no longer holds was deleted or has ended. Only cars
 * listed before the read began are judged by it; a later one is newer than its answer. */
function withoutGone(state: AnnouncementState, items: ListingLiveEvent[], issuedEpoch: number): AnnouncementState {
  const present = new Set(items.map((event) => event.listing_id));
  const entries = state.entries.filter((entry) => present.has(entry.event.listing_id) || entry.epoch > issuedEpoch);
  return entries.length === state.entries.length ? state : keepOnly(state, entries);
}

function unseen(state: AnnouncementState, events: ListingLiveEvent[]): ListingLiveEvent[] {
  const fresh = new Map<string, ListingLiveEvent>();
  for (const event of events) {
    if (!(event.listing_id in state.seen)) fresh.set(event.listing_id, event);
  }
  return [...fresh.values()];
}

function wantedIds(events: ListingLiveEvent[], wanted: Wanted, state: AnnouncementState): string[] {
  return events.filter((event) => wanted(event, state.mode, state.watch)).map((event) => event.listing_id);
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
      added.push({ event, seenAt: seen[id], epoch: state.epoch + 1 });
      listed.add(id);
    }
  }
  return {
    ...state,
    seen: newestOnly(seen),
    entries: [...added, ...state.entries].sort(newestFirst).slice(0, MAX_REMEMBERED_LISTINGS),
    cursor,
    epoch: state.epoch + 1,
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
  return entries.length === state.entries.length ? state : keepOnly(state, entries);
}

/** When the next entry expires, by the tab's clock; null with nothing listed. */
export function nextExpiry(state: AnnouncementState, clockOffset: number): number | null {
  const deadlines = state.entries.map((entry) =>
    Math.min(entry.seenAt + RECENT_RETENTION_MS, Date.parse(entry.event.ends_at) - clockOffset),
  );
  return deadlines.length > 0 ? Math.min(...deadlines) : null;
}

/** Narrows the list, and the banner and held queue with it. */
function keepOnly(state: AnnouncementState, entries: RecentEntry[]): AnnouncementState {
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

/** One person's choices. They never reach tab storage: they live in the page's memory (see
 * `tab-choices.ts`), so a reload, after which no one can prove whose they were, starts afresh. */
export interface PersonalChoices {
  mode: AnnouncementMode;
  closed: string[];
  watch: TabWatch | null;
}

/** NEW-4: the only things kept in tab storage: the cursor and the listing IDs already seen.
 * Public progress, not anyone's choice, so it also survives a reload. No account, user ID,
 * hash or watch is ever stored. */
export interface SavedAnnouncements {
  cursor: string | null;
  seen: Record<string, number>;
}

export const STORAGE_KEY = "turbobid.announcements.v1";

const LISTING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The tab's storage, or null where the browser blocks it: even reading `sessionStorage` throws. */
export function tabStorage(): Storage | null {
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function saveAnnouncements(storage: Storage, state: AnnouncementState): void {
  writeSaved(storage, { cursor: state.cursor, seen: state.seen });
}

/** The tab's saved progress, or null on a first visit or for anything unreadable. Only the
 * allowed fields are kept, and the entry is rewritten with them alone (or removed), so an older
 * entry that held a user ID or choices loses them as soon as it is read. */
export function takeSavedAnnouncements(storage: Storage): SavedAnnouncements | null {
  let value: unknown;
  try {
    value = JSON.parse(storage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    value = undefined;
  }
  if (value === null) return null;
  const saved = projectSaved(value);
  if (saved === null) forgetSaved(storage);
  else writeSaved(storage, saved);
  return saved;
}

function projectSaved(value: unknown): SavedAnnouncements | null {
  if (!isPlainObject(value)) return null;
  return {
    cursor: typeof value.cursor === "string" ? value.cursor : null,
    seen: newestOnly(seenListings(value.seen)),
  };
}

function seenListings(value: unknown): Record<string, number> {
  if (!isPlainObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, number] => LISTING_ID.test(entry[0]) && Number.isFinite(entry[1]),
    ),
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function writeSaved(storage: Storage, saved: SavedAnnouncements): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ cursor: saved.cursor, seen: saved.seen }));
  } catch {
    // Storage full or blocked: the tab still works, it only forgets on reload.
  }
}

function forgetSaved(storage: Storage): void {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Blocked: nothing was readable there anyway.
  }
}
