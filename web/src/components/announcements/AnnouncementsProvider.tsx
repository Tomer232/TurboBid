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
import { usePathname } from "@/i18n/navigation";
import type { ListingLiveEvent } from "@/lib/live/events";
import type { TabWatch } from "@/lib/watch/watch";
import { liveFeed, PUBLICATIONS, type Feed, type FeedStatus, type VisibilitySource } from "@/lib/live/feed";
import {
  announcementsReducer,
  INITIAL_STATE,
  nextExpiry,
  passesFilter,
  saveAnnouncements,
  tabStorage,
  takeSavedAnnouncements,
  type AnnouncementAction,
  type AnnouncementMode,
  type AnnouncementState,
  type ReadAnnouncement,
} from "./announcement-state";
import { readPublications, type PublicationsRead } from "./recent-publications";
import { useTabChoices, type TabChoices } from "./tab-choices";
import { useProtectedActivity } from "./useProtectedActivity";

/** NEW-3: while the stream is down, or a read of the list failed, and the tab is visible,
 * the recent list is read this often. */
export const POLL_INTERVAL_MS = 5_000;

interface Announcements {
  state: AnnouncementState;
  /** Matches only is offered once the visitor has approved a watch (056I). */
  watchAvailable: boolean;
  /** Some flow on the page would lose typed work on leaving: View asks first. */
  unsavedChanges: boolean;
  listOpen: boolean;
  setListOpen(open: boolean): void;
  dismissBanner(): void;
  closeEntry(listingId: string): void;
  setMode(mode: AnnouncementMode): void;
  /** 056I: turns on Matches only with approved chips. `person` is `state.person` from when the
   * visitor asked: the watch is dropped if someone else uses the tab by the time it arrives. */
  setWatch(watch: TabWatch, person: number): void;
  /** Forgets the watch; Matches only falls back to All. */
  clearWatch(): void;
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
  /** The tab's live feed and visibility; tests pass stand-ins. */
  feed?: Feed;
  visibility?: VisibilitySource;
  /** The page's choices and their owner; tests pass one per simulated page load. */
  tabChoices?: TabChoices;
}

/** 056 Demo H: one subscription to new publications for the whole localized app, the tab's
 * announcement state, and the hooks other flows use to hold banners, guard unsaved work or
 * silence their own listing. Reads public data only; it writes nothing to any account. */
export function AnnouncementsProvider({
  children,
  feed,
  visibility,
  tabChoices,
}: AnnouncementsProviderProps) {
  const [state, dispatch] = useReducer(announcementsReducer, INITIAL_STATE);
  const stateRef = useLatest(state);
  const [listOpen, setListOpen] = useState(false);
  const [holds, setHolds] = useState(0);
  const [unsaved, setUnsaved] = useState(0);
  const suppressed = useRef(new Map<string, number>());
  const pathname = usePathname();
  const pathnameRef = useLatest(pathname);
  /** Server time minus tab time, from the last recent-list read: auctions end by the server. */
  const clockOffset = useRef(0);
  /** The tab has read the whole list once, here or before a reload: unseen cars are then missed. */
  const baseline = useRef(false);
  /** Where the feed's subscription started: until the baseline read, cars after it are news. */
  const startCursor = useRef<string | null>(null);
  /** Each read takes the next number; only the newest may change the state. */
  const latestRead = useRef(0);
  /** The last read of the whole list failed: it is retried like a poll until one succeeds. */
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>("idle");

  const wanted = useCallback(
    (event: ListingLiveEvent, mode: AnnouncementMode, watch: TabWatch | null) => {
      const id = event.listing_id;
      // Someone already on that car's page, or a seller on their own success screen, needs no banner.
      const onItsPage = pathnameRef.current === `/listings/${id}`;
      return !onItsPage && !suppressed.current.has(id) && passesFilter(event, mode, watch);
    },
    [pathnameRef],
  );

  /** Reads every page newer than `since`, or the whole list, and applies it unless a newer
   * read began meanwhile: an older answer may still hold a car deleted since. Resolves false
   * for such an older read, and rejects only when the newest read failed. */
  const read = useCallback(
    async (
      since: string | null,
      announce: (result: PublicationsRead) => ReadAnnouncement,
      announceAfter: string | null = null,
    ): Promise<boolean> => {
      const readNumber = ++latestRead.current;
      const isNewest = () => readNumber === latestRead.current;
      const issuedEpoch = stateRef.current.epoch;
      let result: PublicationsRead;
      try {
        result = await readPublications(since);
      } catch (error) {
        if (isNewest()) throw error;
        return false;
      }
      if (!isNewest()) return false;
      clockOffset.current = Date.parse(result.serverTime) - Date.now();
      const now = Date.now();
      dispatch({
        type: "recovered",
        items: result.items,
        cursor: result.cursor,
        now,
        serverNow: now + clockOffset.current,
        announce: announce(result),
        announceAfter,
        complete: (since === null || result.reset) && result.complete,
        issuedEpoch,
        wanted,
      });
      return true;
    },
    [stateRef, wanted],
  );

  /** The whole list: the first read, a reset, a return to the tab, a retry. A tab that never
   * read it before has no idea what it missed, so its first answer is history, not news, except
   * for cars committed after the feed started: the stream would have announced them, and its
   * event may come after this read, which then holds them already. */
  const recover = useCallback(
    async (announceMissed = true): Promise<void> => {
      try {
        const missed = announceMissed && baseline.current;
        const news = announceMissed && !baseline.current ? startCursor.current : null;
        if (!(await read(null, () => (missed ? "summary" : "none"), news))) return;
        baseline.current = true;
        setRecoveryFailed(false);
      } catch {
        setRecoveryFailed(true);
      }
    },
    [read],
  );

  /** One poll: what is newer than the cursor, or the whole list when there is no usable cursor. */
  const poll = useCallback(async (): Promise<void> => {
    const since = stateRef.current.cursor;
    if (since === null || recoveryFailed) return recover();
    try {
      // A refused cursor answers with the whole list: unseen cars in it were missed.
      await read(since, (result) => (result.reset ? "summary" : "banner"));
    } catch {
      // The next tick tries again; the stream may also come back first.
    }
  }, [stateRef, recoveryFailed, read, recover]);

  useEffect(() => {
    // The tab's earlier progress, before the feed's first read, so that read knows what was seen.
    const storage = tabStorage();
    const saved = storage && takeSavedAnnouncements(storage);
    if (!saved) return;
    baseline.current = saved.cursor !== null;
    dispatch({ type: "progressRestored", progress: saved });
  }, []);

  useEffect(
    () =>
      (feed ?? liveFeed()).subscribe(PUBLICATIONS, {
        onEvents: (events) => {
          const now = Date.now();
          dispatch({ type: "published", events, now, serverNow: now + clockOffset.current, wanted });
        },
        onRecover: (reason, cursor) => {
          if (reason === "start") startCursor.current = cursor ?? null;
          void recover();
        },
        onStatus: setFeedStatus,
      }),
    [feed, recover, wanted],
  );

  useEffect(() => {
    // Before the first change there is nothing new, and writing would erase what the tab saved.
    const storage = state !== INITIAL_STATE && tabStorage();
    if (storage) saveAnnouncements(storage, state);
  }, [state]);

  const polling = feedStatus !== "paused" && (feedStatus === "reconnecting" || recoveryFailed);
  usePolling(polling, poll, visibility);
  useExpiry(state, clockOffset, dispatch);
  useTabChoices(tabChoices, state, dispatch, recover);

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
      watchAvailable: state.watch !== null,
      unsavedChanges: unsaved > 0,
      listOpen,
      setListOpen,
      dismissBanner: () => dispatch({ type: "dismissBanner" }),
      closeEntry: (listingId) => dispatch({ type: "closeEntry", listingId }),
      setMode: (mode) => dispatch({ type: "setMode", mode }),
      setWatch: (watch, person) => dispatch({ type: "watchSet", watch, person }),
      clearWatch: () => dispatch({ type: "watchCleared" }),
    }),
    [state, unsaved, listOpen],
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

/** NEW-3: one read every 5 s while `active` and the tab is visible, never two at once. */
function usePolling(active: boolean, poll: () => Promise<void>, visibility: VisibilitySource | undefined): void {
  useEffect(() => {
    if (!active) return;
    const tab = visibility ?? document;
    let inFlight = false;
    const timer = setInterval(() => {
      if (inFlight || tab.visibilityState !== "visible") return;
      inFlight = true;
      void poll().finally(() => {
        inFlight = false;
      });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active, poll, visibility]);
}

/** Drops each entry when it turns 30 minutes old or its auction ends, at that moment, so a
 * banner held open never offers a car that can no longer be bid on. */
function useExpiry(state: AnnouncementState, clockOffset: { current: number }, dispatch: Dispatch): void {
  useEffect(() => {
    const deadline = nextExpiry(state, clockOffset.current);
    if (deadline === null) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      dispatch({ type: "expire", now, serverNow: now + clockOffset.current });
    }, Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [state, clockOffset, dispatch]);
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
