"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";
import type { Search } from "@/lib/conversation";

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
 * the window. The browser's own restoring is off, since it would bring back a place the logo,
 * a new search or another account has replaced; an account change remounts the conversation,
 * and with it this memory. */
export function useBackScroll(
  pageColumn: RefObject<HTMLDivElement | null>,
  inColumn: boolean,
  pathname: string,
  activeView: number,
  search: Search | null,
): void {
  const places = useRef(new Map<string, Place>());
  const backTo = useRef<string | null>(null);
  const results = resultsOf(search);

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
    const scroller = inColumn ? column : window;
    if (!scroller) return;
    const remember = () => {
      const top = inColumn && column ? column.scrollTop : window.scrollY;
      places.current.set(currentAddress(), { top, activeView, results });
    };
    scroller.addEventListener("scroll", remember, { passive: true });
    return () => scroller.removeEventListener("scroll", remember);
  }, [pageColumn, inColumn, activeView, results]);

  const restoreOrReset = useEffectEvent(() => {
    const address = currentAddress();
    const wentBack = backTo.current === address;
    backTo.current = null;
    const place = wentBack ? places.current.get(address) : undefined;
    const top = place && place.activeView === activeView && place.results === results ? place.top : 0;
    if (window.location.hash) return;
    if (inColumn) pageColumn.current?.scrollTo({ top });
    // Next scrolls the window to the top of a new page itself.
    else if (wentBack) window.scrollTo({ top });
  });

  // Only a change of page restores or resets the place; scrolling and new results do not.
  useLayoutEffect(() => restoreOrReset(), [pathname]);
}
