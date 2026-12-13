"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";
import type { Search } from "@/lib/conversation";

/** Which scroller shows what: the window shows the page or, on a narrow screen with the
 * conversation open, the chat pane; on a wide one the page scrolls in its own column. */
export type Scroller = "window" | "chat" | "column";

/** Where a page's scroller was, and what it showed then. */
interface Place {
  top: number;
  activeView: number;
  results: unknown;
}

/** What a place belongs to: the answer or the filters on screen, or the browsing view. */
function resultsOf(search: Search | null): unknown {
  if (search === null) return null;
  return search.kind === "found" ? search.answer : search.filters;
}

function currentAddress(): string {
  return window.location.pathname + window.location.search;
}

/** 059A HR-2: Back returns a page to where its scroller was, when it shows the same results
 * and the logo has not cleared the view since; otherwise it starts at the top, and so does any
 * other visit. The scroller is the open conversation's page column on a wide screen, otherwise
 * the window. While a narrow screen shows the chat pane, the window's place is the chat's, not
 * the page's, so it is not remembered for the page (059C). The browser's own restoring is off, since it would bring back a place the logo,
 * a new search or another account has replaced; an account change remounts the conversation,
 * and with it this memory. */
export function useBackScroll(
  pageColumn: RefObject<HTMLDivElement | null>,
  scroller: Scroller,
  pathname: string,
  activeView: number,
  search: Search | null,
): void {
  const places = useRef(new Map<string, Place>());
  const backTo = useRef<string | null>(null);
  const results = resultsOf(search);
  const inColumn = scroller === "column";
  const showsPage = scroller !== "chat";

  useEffect(() => {
    const onBackOrForward = () => {
      backTo.current = currentAddress();
    };
    const restoring = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    window.addEventListener("popstate", onBackOrForward);
    return () => {
      window.history.scrollRestoration = restoring;
      window.removeEventListener("popstate", onBackOrForward);
    };
  }, []);

  useEffect(() => {
    const column = pageColumn.current;
    const target = inColumn ? column : window;
    if (!target || !showsPage) return;
    const remember = () => {
      const top = inColumn && column ? column.scrollTop : window.scrollY;
      places.current.set(currentAddress(), { top, activeView, results });
    };
    target.addEventListener("scroll", remember, { passive: true });
    return () => target.removeEventListener("scroll", remember);
  }, [pageColumn, inColumn, showsPage, activeView, results]);

  const restoreOrReset = useEffectEvent(() => {
    const address = currentAddress();
    const wentBack = backTo.current === address;
    backTo.current = null;
    const place = wentBack ? places.current.get(address) : undefined;
    const top = place && place.activeView === activeView && place.results === results ? place.top : 0;
    if (window.location.hash || !showsPage) return;
    if (inColumn) pageColumn.current?.scrollTo({ top });
    // Next scrolls the window to the top of a new page itself.
    else if (wentBack) window.scrollTo({ top });
  });

  // Only a change of page restores or resets the place; scrolling and new results do not.
  useLayoutEffect(() => restoreOrReset(), [pathname]);
}
