"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSession } from "@/components/session/SessionProvider";
import { usePathname } from "@/i18n/navigation";
import type { ListingLiveEvent } from "@/lib/live/events";
import { liveFeed, PUBLICATIONS, type FeedStatus, type LiveFeed, type RecoveryReason, type VisibilitySource } from "@/lib/live/feed";
import { getRecentPublications } from "@/lib/live/publications";
import {
  announcementsReducer,
  INITIAL_STATE,
  passesFilter,
  readSavedAnnouncements,
  saveAnnouncements,
  type AnnouncementAction,
  type AnnouncementMode,
  type AnnouncementState,
  type ListingWatch,
  type Wanted,
} from "./announcement-state";
import { useProtectedActivity } from "./useProtectedActivity";

/** NEW-3: while the stream is down and the tab visible, the recent list is read this often. */
export const POLL_INTERVAL_MS = 5_000;
const POLL_LIMIT = 20;
const EXPIRY_CHECK_MS = 15_000;

interface Announcements {
  state: AnnouncementState;
  /** Matches only is offered once I supplies a watch. */
  watchAvailable: boolean;
  /** Some flow on the page would lose typed work on leaving: View asks first. */
  unsavedChanges: boolean;
  listOpen: boolean;
  setListOpen(open: boolean): void;
  dismissBanner(): void;
  closeEntry(listingId: string): void;
  setMode(mode: AnnouncementMode): void;
}

interface Guards {
  /** Each returns its release. */
  hold(): () => void;
  markUnsaved(): () => void;
  suppress(listingId: string): () => void;
}

const AnnouncementsContext = createContext<Announcements | null>(null);
const GuardsContext = createContext<Guards | null>(null);

interface AnnouncementsProviderProps {
  children: ReactNode;
  /** I's one-question watch for this tab, or null for none. */
  watch?: ListingWatch | null;
  /** The tab's live feed and visibility; tests pass stand-ins. */
  feed?: Pick<LiveFeed, "subscribe">;
  visibility?: VisibilitySource;
}

/** 056 Demo H: one subscription to new publications for the whole localized app, the tab's
 * announcement state, and the hooks other flows use to hold banners, guard unsaved work or
 * silence their own listing. Reads public data only; it writes nothing to any account. */
export function AnnouncementsProvider({ children, watch = null, feed, visibility }: AnnouncementsProviderProps) {
  const [state, dispatch] = useReducer(announcementsReducer, INITIAL_STATE);
  const stateRef = useLatest(state);
  const [listOpen, setListOpen] = useState(false);
  const [holds, setHolds] = useState(0);
  const [unsaved, setUnsaved] = useState(0);
  const suppressed = useRef(new Map<string, number>());
  const pathname = usePathname();
  const pathnameRef = useLatest(pathname);
  const watchRef = useLatest(watch);
  /** Server time minus tab time, from the last recent-list read: auctions end by the server. */
  const clockOffset = useRef(0);
  /** Whether this tab had announcements before this page load: unseen ones are then missed. */
  const returning = useRef(false);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>("idle");

  const wanted = useCallback(
    (event: ListingLiveEvent, mode: AnnouncementMode) => {
      const id = event.listing_id;
      // Someone already on that car's page, or a seller on their own success screen, needs no banner.
      const onItsPage = pathnameRef.current === `/listings/${id}`;
      return !onItsPage && !suppressed.current.has(id) && passesFilter(event, mode, watchRef.current);
    },
    [pathnameRef, watchRef],
  );

  const readRecent = useCallback(
    async (catchUp: boolean): Promise<void> => {
      const recent = await getRecentPublications();
      clockOffset.current = Date.parse(recent.server_time) - Date.now();
      dispatch({ type: "recovered", items: recent.items, cursor: recent.cursor, now: Date.now(), catchUp, wanted });
    },
    [wanted],
  );

  useEffect(() => {
    // The tab's earlier state first, so the feed's first read knows what this tab has seen.
    const saved = readSavedAnnouncements(sessionStorage);
    returning.current ||= saved !== null;
    if (saved !== null) dispatch({ type: "restored", saved });
    const onRecover = (reason: RecoveryReason) => {
      // NEW-3: the first read of a new tab is history, never a banner.
      const catchUp = reason !== "start" || returning.current;
      returning.current = true;
      void readRecent(catchUp).catch(() => undefined);
    };
    return (feed ?? liveFeed()).subscribe(PUBLICATIONS, {
      onEvents: (events) => dispatch({ type: "published", events, now: Date.now(), wanted }),
      onRecover,
      onStatus: setFeedStatus,
    });
  }, [feed, readRecent, wanted]);

  useEffect(() => {
    // Before the first change there is nothing new, and writing would erase what the tab saved.
    if (state !== INITIAL_STATE) saveAnnouncements(sessionStorage, state);
  }, [state]);

  usePollingWhileReconnecting(feedStatus, stateRef, wanted, dispatch, readRecent, visibility);
  useExpiry(state.entries.length > 0, clockOffset, dispatch);
  useAccountIsolation(dispatch, readRecent);

  const protectedActivity = useProtectedActivity();
  const holding = holds > 0 || protectedActivity;
  useEffect(() => {
    if (holding !== stateRef.current.holding) dispatch({ type: "hold", holding, now: Date.now() });
  }, [holding, stateRef]);

  const guards = useMemo<Guards>(
    () => ({
      hold: counter(setHolds),
      markUnsaved: counter(setUnsaved),
      suppress(listingId) {
        const count = suppressed.current;
        count.set(listingId, (count.get(listingId) ?? 0) + 1);
        dispatch({ type: "silence", listingId });
        return () => {
          const left = (count.get(listingId) ?? 1) - 1;
          if (left > 0) count.set(listingId, left);
          else count.delete(listingId);
        };
      },
    }),
    [],
  );

  const announcements = useMemo<Announcements>(
    () => ({
      state,
      watchAvailable: watch !== null,
      unsavedChanges: unsaved > 0,
      listOpen,
      setListOpen,
      dismissBanner: () => dispatch({ type: "dismissBanner" }),
      closeEntry: (listingId) => dispatch({ type: "closeEntry", listingId }),
      setMode: (mode) => dispatch({ type: "setMode", mode }),
    }),
    [state, watch, unsaved, listOpen],
  );

  return (
    <GuardsContext.Provider value={guards}>
      <AnnouncementsContext.Provider value={announcements}>{children}</AnnouncementsContext.Provider>
    </GuardsContext.Provider>
  );
}

/** The latest value for callbacks that run outside render (feed events, timers). */
function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

function counter(setCount: (update: (count: number) => number) => void): () => () => void {
  return () => {
    setCount((count) => count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setCount((count) => count - 1);
    };
  };
}

type Dispatch = (action: AnnouncementAction) => void;

/** NEW-3: incremental reads from the newest cursor, every 5 s, only while the stream is down
 * and the tab is visible. A cursor the service no longer accepts falls back to one summary. */
function usePollingWhileReconnecting(
  status: FeedStatus,
  stateRef: { readonly current: AnnouncementState },
  wanted: Wanted,
  dispatch: Dispatch,
  readRecent: (catchUp: boolean) => Promise<void>,
  visibility: VisibilitySource | undefined,
): void {
  useEffect(() => {
    if (status !== "reconnecting") return;
    const tab = visibility ?? document;
    let inFlight = false;
    const poll = async () => {
      const since = stateRef.current.cursor;
      if (inFlight || tab.visibilityState !== "visible") return;
      inFlight = true;
      try {
        if (since === null) return await readRecent(true);
        const recent = await getRecentPublications({ since, limit: POLL_LIMIT });
        if (recent.reset) return await readRecent(true);
        // Newest first from the service; announce in publication order.
        const events = [...recent.items].reverse();
        dispatch({ type: "published", events, now: Date.now(), wanted });
      } catch {
        // The next tick tries again; the stream may also come back first.
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(() => void poll(), POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [status, stateRef, wanted, dispatch, readRecent, visibility]);
}

function useExpiry(hasEntries: boolean, clockOffset: { current: number }, dispatch: Dispatch): void {
  useEffect(() => {
    if (!hasEntries) return;
    const check = () => {
      const now = Date.now();
      dispatch({ type: "expire", now, serverNow: now + clockOffset.current });
    };
    check();
    const timer = setInterval(check, EXPIRY_CHECK_MS);
    return () => clearInterval(timer);
  }, [hasEntries, clockOffset, dispatch]);
}

/** ADR 015: after an account change nothing chosen by the previous person stays. The first
 * known session is the baseline, not a change. */
function useAccountIsolation(dispatch: Dispatch, readRecent: (catchUp: boolean) => Promise<void>): void {
  const { user } = useSession();
  const accountId = user === undefined ? undefined : (user?.id ?? null);
  const previous = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (accountId === undefined) return;
    const changed = previous.current !== undefined && previous.current !== accountId;
    previous.current = accountId;
    if (!changed) return;
    dispatch({ type: "accountChanged" });
    void readRecent(false).catch(() => undefined);
  }, [accountId, dispatch, readRecent]);
}

export function useAnnouncements(): Announcements | null {
  return useContext(AnnouncementsContext);
}

/** For a flow a banner must not interrupt (a confirmation, an upload): banners wait while
 * `active` and return as one summary afterwards. Typing and open dialogs are detected without
 * it. Does nothing outside the provider. */
export function useHoldNewListings(active: boolean): void {
  const guards = useContext(GuardsContext);
  useEffect(() => (active && guards ? guards.hold() : undefined), [active, guards]);
}

/** For a flow with typed work that leaving would lose: View then offers to stay. */
export function useUnsavedChanges(active: boolean): void {
  const guards = useContext(GuardsContext);
  useEffect(() => (active && guards ? guards.markUnsaved() : undefined), [active, guards]);
}

/** For the seller's own publication result: that listing raises no public banner here. */
export function useSuppressNewListing(listingId: string | null): void {
  const guards = useContext(GuardsContext);
  useEffect(
    () => (listingId !== null && guards ? guards.suppress(listingId) : undefined),
    [listingId, guards],
  );
}
