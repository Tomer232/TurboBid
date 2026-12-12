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
import { useSession } from "@/components/session/SessionProvider";
import { usePathname } from "next/navigation";
import {
  lastTwoCars,
  TURNS_BEFORE_CONVERSATION,
  withViewedCar,
  type ComparedCar,
  type ComparisonTurn,
  type Search,
  type SearchAction,
  type Subject,
  type Turn,
} from "@/lib/conversation";

/** Which pane a phone or a narrow window shows while the conversation is open (§3). */
export type Pane = "chat" | "page";

// §2: the chat column beside the page from this width; below it, one pane at a time.
const WIDE_SCREEN = "(min-width: 1200px)";

export interface Conversation {
  searchState?: [Search | null, (search: Search | null) => void];
  turns: Turn[];
  /** §1: from the second buyer turn, on a page with a chat bar, until the buyer collapses it. */
  open: boolean;
  collapsed: boolean;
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
   * conversation shows it (on a narrow screen, on the chat pane); false when the page should. */
  compare: (text: string) => { turn: ComparisonTurn; inChat: boolean };
}

function doNothing(): void {}

/** Outside a provider (a component test) there is no conversation: the single-turn layout. */
const NO_CONVERSATION: Conversation = {
  turns: [],
  open: false,
  collapsed: false,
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
  viewedCars: [],
  setSubject: doNothing,
  viewCar: doNothing,
  restoreSearch: () => false,
  pendingRestoreRef: { current: null },
  searchRestorerRef: { current: null },
  compare: (text) => ({ turn: { kind: "comparison", id: "", text, cars: null }, inChat: false }),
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
  collapsed: boolean;
}

const EMPTY_HISTORY: History = { turns: [], viewedCars: [], collapsed: false };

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
  if (pathname !== "/" && search) setSearch(null);
  const [subject, setSubject] = useState<Subject | null>(null);
  const [paneOfRoute, setPaneOfRoute] = useState<{ route: string; pane: Pane }>({ route: pathname, pane: "page" });
  const [composerSlot, setComposerElement] = useState<HTMLElement | null>(null);
  const pendingRestoreRef = useRef<SearchAction | null>(null);
  const searchRestorerRef = useRef<((turn: SearchAction) => void) | null>(null);

  // §3: a newly visited page opens on its own pane.
  const pane = paneOfRoute.route === pathname ? paneOfRoute.pane : "page";
  const open = history.turns.length >= TURNS_BEFORE_CONVERSATION && !history.collapsed && subject !== null;
  const setPane = useCallback((next: Pane) => setPaneOfRoute({ route: pathname, pane: next }), [pathname]);

  const addTurn = useCallback((turn: Turn) => {
    setHistory((current) => ({ ...current, turns: [...current.turns, turn] }));
  }, []);
  const updateTurn = useCallback((id: string, change: (turn: Turn) => Turn) => {
    setHistory((current) => ({ ...current, turns: current.turns.map((turn) => (turn.id === id ? change(turn) : turn)) }));
  }, []);
  const removeTurn = useCallback((id: string) => {
    setHistory((current) => ({ ...current, turns: current.turns.filter((turn) => turn.id !== id) }));
  }, []);
  const setCollapsed = useCallback((collapsed: boolean) => setHistory((current) => ({ ...current, collapsed })), []);
  const viewCar = useCallback((car: ComparedCar) => {
    setHistory((current) => ({ ...current, viewedCars: withViewedCar(current.viewedCars, car) }));
  }, []);
  const compare = useCallback(
    (text: string) => {
      const turn: ComparisonTurn = { kind: "comparison", id: newTurnId(), text, cars: lastTwoCars(history.viewedCars) };
      const inChat = history.turns.length + 1 >= TURNS_BEFORE_CONVERSATION && !history.collapsed;
      addTurn(turn);
      if (inChat && !wide) setPane("chat");
      return { turn, inChat };
    },
    [history, addTurn, wide, setPane],
  );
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
      collapsed: history.collapsed,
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
      viewedCars: history.viewedCars,
      setSubject,
      viewCar,
      restoreSearch,
      pendingRestoreRef,
      searchRestorerRef,
      compare,
    }),
    [history, search, open, setCollapsed, subject, wide, pane, setPane, composerSlot, addTurn, updateTurn, removeTurn, reset, viewCar, restoreSearch, compare],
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
