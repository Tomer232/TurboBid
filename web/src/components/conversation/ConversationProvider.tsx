"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { forgetAskedListing } from "@/components/home/featured-return";
import { useSession } from "@/components/session/SessionProvider";
import { usePathname } from "next/navigation";
import {
  lastTwoCars,
  opensConversation,
  withViewedCar,
  type ComparedCar,
  type ComparisonTurn,
  type Search,
  type SearchAction,
  type Subject,
  type Turn,
} from "@/lib/conversation";
import { resetTurnViews } from "./turn-views";
import { useQuestionSource, type QuestionSource } from "./useQuestionSource";
import { WorkspaceEvents } from "./workspace-events";

/** Which pane a phone or a narrow window shows while the conversation is open (§3). */
export type Pane = "chat" | "page";

// §2: the chat column beside the page from this width; below it, one pane at a time.
export const WIDE_SCREEN = "(min-width: 1200px)";

export interface Conversation extends QuestionSource {
  searchState?: [Search | null, (search: Search | null) => void];
  turns: Turn[];
  /** Opens automatically on the first turn sent from home (ADR 017), elsewhere on the second, or
   * from the agent mark even with no turn yet (059C CC-4). */
  open: boolean;
  setCollapsed: (collapsed: boolean) => void;
  subject: Subject | null;
  /** True on a screen wide enough for the chat column beside the page. */
  wide: boolean;
  pane: Pane;
  setPane: (pane: Pane) => void;
  /** Where the chat bar goes while the conversation shows it; null for its usual floating dock. */
  composerSlot: HTMLElement | null;
  setComposerElement: (element: HTMLElement | null) => void;
  addTurn: (turn: Turn) => void;
  updateTurn: (id: string, change: (turn: Turn) => Turn) => void;
  removeTurn: (id: string) => void;
  /** §1: a deliberate new conversation. */
  reset: () => void;
  /** 059A HR-3, 065A: the logo's and Buy's reset of the active view only. The turns stay; the
   * visible search, any search waiting to be restored, the open chat and the sell view do not. */
  resetActiveView: () => void;
  /** 065A: the Sell, Buy and submit signals for this tab's conversation. */
  workspace: WorkspaceEvents;
  /** Changes on every active-view reset, so the home page can start again from nothing. */
  activeView: number;
  /** HR-3: called when a search or restore starts. The returned check is false once the active
   * view has been reset since, so a late reply can settle its turn and nothing else. */
  claimActiveView: () => () => boolean;
  viewedCars: ComparedCar[];
  setSubject: (subject: Subject | null) => void;
  viewCar: (car: ComparedCar) => void;
  /** §7: brings back an earlier search: on the home page at once, or once it opens. True when
   * the home page showed it already. */
  restoreSearch: (turn: SearchAction) => boolean;
  /** The search the home page should open with, if one was asked for before it opened. */
  pendingRestoreRef: RefObject<SearchAction | null>;
  /** The home page's way of showing a restored search, while it shows. */
  searchRestorerRef: RefObject<((turn: SearchAction) => void) | null>;
  /** §7: compares the last two cars opened, as a new turn. `inChat` is true when the open
   * conversation shows it (on a narrow screen, on the chat pane); false when the page should.
   * 065G: `announce` sends the submit signal first, as home does for every turn it sends. */
  compare: (text: string, announce?: boolean) => { turn: ComparisonTurn; inChat: boolean };
  /** 059C CC-1, CC-2: opens this listing's conversation once its page registers it as the subject. */
  requestListingChat: (listingId: string) => void;
  /** CC-2: changes each time a requested listing conversation opens with a composer to focus. */
  composerFocusRequest: number;
  /** 059J J4: one object per visit to a page. A language switch keeps the visit, as the address
   * past its language prefix stays the same; going to another page starts a new one. Null with no
   * provider, where nothing outlives a mount. */
  pageVisit: object | null;
}

function doNothing(): void {}

/** Outside a provider (a component test) there is no conversation: the single-turn layout. */
const NO_CONVERSATION: Conversation = {
  turns: [],
  open: false,
  setCollapsed: doNothing,
  subject: null,
  wide: false,
  pane: "page",
  setPane: doNothing,
  composerSlot: null,
  setComposerElement: doNothing,
  addTurn: doNothing,
  updateTurn: doNothing,
  removeTurn: doNothing,
  reset: doNothing,
  resetActiveView: doNothing,
  workspace: new WorkspaceEvents(),
  activeView: 0,
  claimActiveView: () => () => true,
  viewedCars: [],
  setSubject: doNothing,
  viewCar: doNothing,
  restoreSearch: () => false,
  pendingRestoreRef: { current: null },
  searchRestorerRef: { current: null },
  compare: (text) => ({ turn: { kind: "comparison", id: "", text, cars: null }, inChat: false }),
  requestListingChat: doNothing,
  composerFocusRequest: 0,
  pageVisit: null,
  questionSource: null,
  showQuestionSource: doNothing,
  endQuestionSource: doNothing,
};

const ConversationContext = createContext<Conversation>(NO_CONVERSATION);

export function useConversation(): Conversation {
  return useContext(ConversationContext);
}

function subscribeToWidth(onChange: () => void): () => void {
  const query = window.matchMedia(WIDE_SCREEN);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function useWideScreen(): boolean {
  return useSyncExternalStore(
    subscribeToWidth,
    () => window.matchMedia(WIDE_SCREEN).matches,
    () => false,
  );
}

let turnCount = 0;

/** A turn id unique within the tab; `crypto.randomUUID` needs a secure context. */
export function newTurnId(): string {
  turnCount += 1;
  return `turn-${turnCount}`;
}

interface History {
  turns: Turn[];
  viewedCars: ComparedCar[];
  /** Undefined until the buyer explicitly opens or collapses the history. */
  collapsed?: boolean;
  /** 059A HR-1: the logo collapsed it, until the buyer's next turn. */
  collapsedByLogo?: boolean;
}

const EMPTY_HISTORY: History = { turns: [], viewedCars: [] };

// CC-2: a request older than this is a navigation that failed or went elsewhere.
const LISTING_CHAT_REQUEST_MS = 20_000;

interface ListingChatRequest {
  listingId: string;
  requestedAt: number;
  /** The page it was made on, until the listing's own page shows. */
  from: string | null;
}

/** CC-2: the one-use request to open a listing's conversation, kept until that listing's page
 * registers it as the subject. Another listing or page, a page that never registers (404, an
 * error) or an old request drops it, so it can never open a different car's conversation.
 * `registerSubject` wraps the subject's setter to consume it. */
function useListingChatRequest(
  pathname: string,
  setSubject: (subject: Subject | null) => void,
  openListingChat: (listingId: string) => void,
) {
  const request = useRef<ListingChatRequest | null>(null);
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);

  useEffect(() => {
    const pending = request.current;
    if (!pending || pathname === pending.from) return;
    if (pathname === `/listings/${pending.listingId}`) pending.from = null;
    else request.current = null;
  }, [pathname]);

  const registerSubject = useCallback(
    (subject: Subject | null) => {
      setSubject(subject);
      const pending = request.current;
      if (!pending || subject?.kind !== "listing") return;
      request.current = null;
      if (subject.listingId !== pending.listingId || Date.now() - pending.requestedAt > LISTING_CHAT_REQUEST_MS) return;
      openListingChat(subject.listingId);
      if (subject.canAsk) setComposerFocusRequest((count) => count + 1);
    },
    [setSubject, openListingChat],
  );

  const requestListingChat = useCallback((listingId: string) => {
    request.current = { listingId, requestedAt: Date.now(), from: pathname };
  }, [pathname]);
  const cancelListingChat = useCallback(() => {
    request.current = null;
  }, []);
  return { registerSubject, requestListingChat, cancelListingChat, composerFocusRequest };
}

/** The account the history belongs to: undefined while unknown, null when signed out. */
function useAccountId(): string | null | undefined {
  const { user } = useSession();
  return user === undefined ? undefined : (user?.id ?? null);
}

/** Remount the buyer state on reset or departure from a signed-in account. Late replies
 * still point at the previous provider and cannot populate the new conversation. */
export function ConversationProvider({ children }: { children: ReactNode }) {
  const accountId = useAccountId();
  const [owner, setOwner] = useState(accountId);
  const [generation, setGeneration] = useState(0);
  const reset = useCallback(() => setGeneration((value) => value + 1), []);
  if (accountId !== owner && accountId !== undefined) {
    setOwner(accountId);
    if (owner) reset();
  }
  return <BuyerConversation key={generation} reset={reset}>{children}</BuyerConversation>;
}

function BuyerConversation({ children, reset }: { children: ReactNode; reset: () => void }) {
  const pathname = usePathname().replace(/^\/(en|he)(?=\/|$)/, "") || "/";
  const wide = useWideScreen();
  const [history, setHistory] = useState<History>(EMPTY_HISTORY);
  const [search, setSearch] = useState<Search | null>(null);
  const [subject, setSubject] = useState<Subject | null>(null);
  const [paneOfRoute, setPaneOfRoute] = useState<{ route: string; pane: Pane }>({ route: pathname, pane: "page" });
  const [composerSlot, setComposerElement] = useState<HTMLElement | null>(null);
  const pendingRestoreRef = useRef<SearchAction | null>(null);
  const searchRestorerRef = useRef<((turn: SearchAction) => void) | null>(null);
  const [activeView, setActiveView] = useState(0);
  const activeViewRef = useRef(0);
  const [visit, setVisit] = useState({ route: pathname, key: {} });
  const [workspace] = useState(() => new WorkspaceEvents());
  if (visit.route !== pathname) setVisit({ route: pathname, key: {} });

  // §3: a newly visited page opens on its own pane.
  const pane = paneOfRoute.route === pathname ? paneOfRoute.pane : "page";
  const collapsed = history.collapsed ?? !opensConversation(history.turns, subject?.kind === "search");
  // CC-4: an explicit open shows the conversation before its first turn.
  const open = !collapsed && subject !== null;
  const setPane = useCallback((next: Pane) => setPaneOfRoute({ route: pathname, pane: next }), [pathname]);

  const addTurn = useCallback((turn: Turn) => {
    setHistory((current) => ({
      ...current,
      turns: [...current.turns, turn],
      ...(current.collapsedByLogo && { collapsed: undefined, collapsedByLogo: false }),
    }));
  }, []);
  const updateTurn = useCallback((id: string, change: (turn: Turn) => Turn) => {
    setHistory((current) => ({ ...current, turns: current.turns.map((turn) => (turn.id === id ? change(turn) : turn)) }));
  }, []);
  const removeTurn = useCallback((id: string) => {
    setHistory((current) => ({ ...current, turns: current.turns.filter((turn) => turn.id !== id) }));
  }, []);
  const setCollapsed = useCallback(
    (collapsed: boolean) => setHistory((current) => ({ ...current, collapsed, collapsedByLogo: false })),
    [],
  );
  const viewCar = useCallback((car: ComparedCar) => {
    setHistory((current) => ({ ...current, viewedCars: withViewedCar(current.viewedCars, car) }));
  }, []);
  const compare = useCallback(
    (text: string, announce = false) => {
      const turn: ComparisonTurn = { kind: "comparison", id: newTurnId(), text, cars: lastTwoCars(history.viewedCars) };
      if (announce) workspace.emit({ kind: "submit", turnId: turn.id, viewGeneration: activeViewRef.current, words: text });
      // CC-4 with 059A HR-1: an explicit open shows the comparison in chat; a logo collapse does not hide it.
      const collapsedByBuyer = history.collapsed === true && !history.collapsedByLogo;
      const inChat = history.collapsed === false
        || (opensConversation([...history.turns, turn], subject?.kind === "search") && !collapsedByBuyer);
      addTurn(turn);
      if (inChat && !wide) setPane("chat");
      return { turn, inChat };
    },
    [history, subject, addTurn, wide, setPane, workspace],
  );
  // CC-3: on a narrow screen, a car's conversation opened from Ask shows the chat first.
  const openListingChat = useCallback((listingId: string) => {
    setCollapsed(false);
    if (!wide) setPaneOfRoute({ route: `/listings/${listingId}`, pane: "chat" });
  }, [setCollapsed, wide]);
  const { registerSubject, requestListingChat, cancelListingChat, composerFocusRequest } = useListingChatRequest(pathname, setSubject, openListingChat);
  const { questionSource, showQuestionSource, endQuestionSource } = useQuestionSource(pathname, wide, pane, setPaneOfRoute);
  const resetActiveView = useCallback(() => {
    activeViewRef.current += 1;
    // 059C CC-2, CC-3: the logo also spends any Ask still on its way and the carousel's return.
    cancelListingChat();
    forgetAskedListing();
    pendingRestoreRef.current = null;
    setSearch(null);
    setHistory((current) => ({ ...current, collapsed: true, collapsedByLogo: true }));
    setPaneOfRoute({ route: pathname, pane: "page" });
    setActiveView(activeViewRef.current);
    // 065G: on any page, not only while home and its listener are mounted.
    resetTurnViews();
    workspace.emit({ kind: "buy", viewGeneration: activeViewRef.current });
  }, [pathname, cancelListingChat, workspace]);
  const claimActiveView = useCallback(() => {
    const claimed = activeViewRef.current;
    return () => activeViewRef.current === claimed;
  }, []);
  const restoreSearch = useCallback((turn: SearchAction) => {
    if (searchRestorerRef.current) {
      searchRestorerRef.current(turn);
      return true;
    }
    pendingRestoreRef.current = turn;
    return false;
  }, []);

  const conversation = useMemo<Conversation>(
    () => ({
      searchState: [search, setSearch],
      turns: history.turns,
      open,
      setCollapsed,
      subject,
      wide,
      pane,
      setPane,
      composerSlot: open && (wide || pane === "chat") ? composerSlot : null,
      setComposerElement,
      addTurn,
      updateTurn,
      removeTurn,
      reset,
      resetActiveView,
      workspace,
      activeView,
      claimActiveView,
      viewedCars: history.viewedCars,
      setSubject: registerSubject,
      viewCar,
      restoreSearch,
      pendingRestoreRef,
      searchRestorerRef,
      compare,
      requestListingChat,
      composerFocusRequest,
      pageVisit: visit.key,
      questionSource,
      showQuestionSource,
      endQuestionSource,
    }),
    [history, search, open, setCollapsed, subject, wide, pane, setPane, composerSlot, addTurn, updateTurn, removeTurn, reset, resetActiveView, workspace, activeView, claimActiveView, viewCar, restoreSearch, compare, registerSubject, requestListingChat, composerFocusRequest, visit, questionSource, showQuestionSource, endQuestionSource],
  );

  return <ConversationContext.Provider value={conversation}>{children}</ConversationContext.Provider>;
}

/** §5: the page's subject for the chat bar while the page shows, and the car it opened. */
export function useConversationSubject(subject: Subject | null, car?: ComparedCar): void {
  const { setSubject, viewCar } = useConversation();
  const subjectKey = JSON.stringify(subject);
  const carKey = JSON.stringify(car ?? null);

  useEffect(() => {
    setSubject(JSON.parse(subjectKey) as Subject | null);
    return () => setSubject(null);
  }, [subjectKey, setSubject]);

  // A buyer can request a comparison as soon as the newly opened car is visible.
  useLayoutEffect(() => {
    const opened = JSON.parse(carKey) as ComparedCar | null;
    if (opened) viewCar(opened);
  }, [carKey, viewCar]);
}

/** §7: while the home page shows, a search restored from the history shows on it at once. A
 * choice made on a listing waits until home mounts. */
export function useSearchRestorer(show: (turn: SearchAction) => void): void {
  const { searchRestorerRef, pendingRestoreRef } = useConversation();
  const latestShow = useRef(show);

  useEffect(() => {
    latestShow.current = show;
  });

  useEffect(() => {
    searchRestorerRef.current = (turn) => latestShow.current(turn);
    const pending = pendingRestoreRef.current;
    pendingRestoreRef.current = null;
    if (pending) latestShow.current(pending);
    return () => {
      searchRestorerRef.current = null;
    };
  }, [searchRestorerRef, pendingRestoreRef]);
}
