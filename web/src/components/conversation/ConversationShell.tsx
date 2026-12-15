"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useShownCarAnswers } from "@/components/car-answers/useShownCarAnswers";
import { Button } from "@/components/ui/button";
import { BidInConversation } from "./BidInConversation";
import { useConversation, WIDE_SCREEN, type Pane } from "./ConversationProvider";
import { Transcript } from "./Transcript";
import { useBackScroll, type Scroller } from "./useBackScroll";

// §2: from 1200px, a chat column of about 30% at the inline start beside the page, each
// scrolling on its own under the shared header (77px tall from 700px).
const SPLIT =
  "flex flex-col xl:grid xl:h-[calc(100dvh-77px)] xl:grid-cols-[minmax(340px,30%)_minmax(0,1fr)]";
// On a phone the pane fills the window under the header and the switch, so the bar sits at its foot.
const CHAT_COLUMN =
  "flex min-w-0 flex-col bg-surface-0 max-xl:min-h-[calc(100dvh-125px)] md:max-xl:min-h-[calc(100dvh-139px)] xl:relative xl:overflow-hidden xl:border-e xl:border-ink";
// Keep absolutely positioned content (including offscreen labels) inside its scrollport.
const PAGE_COLUMN = "min-w-0 xl:relative xl:overflow-y-auto";

// §3: the compact switch under the header on phones and narrow windows; the header itself is
// sticky from 700px only.
const SWITCH = "sticky top-0 z-2 flex gap-1 border-b border-line bg-surface-0 px-4 py-2 md:top-19.25 xl:hidden";
const SWITCH_BUTTON = "min-h-11 flex-1 rounded-md aria-pressed:bg-ink aria-pressed:text-surface-0";

function PaneSwitch() {
  const t = useTranslations("conversation");
  const { subject, pane, setPane } = useConversation();
  const panes: [Pane, string][] = [
    ["chat", t("pane_chat")],
    ["page", t(subject?.kind === "listing" ? "pane_car" : "pane_results")],
  ];

  return (
    <div role="group" aria-label={t("pane_label")} className={SWITCH}>
      {panes.map(([name, label]) => (
        <Button
          key={name}
          type="button"
          variant="outline"
          className={SWITCH_BUTTON}
          aria-pressed={pane === name}
          onClick={() => setPane(name)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

/** §3, 059C CC-4: the page and the chat pane each keep their place when the conversation opens,
 * closes or switches panes on the same page, so a toggle never jumps to the top. A change of
 * page is useBackScroll's: this only takes up the place it leaves. */
function usePageScroll(
  pageColumn: RefObject<HTMLDivElement | null>,
  open: boolean,
  scroller: Scroller,
  pathname: string,
): void {
  const place = useRef({ page: 0, chat: 0 });
  const shown = useRef({ scroller, pathname });

  // A layout effect, so a scroll the browser clamps during the change is never recorded.
  useLayoutEffect(() => {
    const column = pageColumn.current;
    const record = () => {
      // Across 1200px the CSS layout changes before React does, and the scroll the browser
      // clamps meanwhile belongs to neither layout.
      if (open && window.matchMedia(WIDE_SCREEN).matches !== (scroller === "column")) return;
      if (scroller === "column") place.current.page = column?.scrollTop ?? 0;
      else place.current[scroller === "chat" ? "chat" : "page"] = window.scrollY;
    };
    const target = scroller === "column" ? column : window;
    target?.addEventListener("scroll", record, { passive: true });
    return () => target?.removeEventListener("scroll", record);
  }, [pageColumn, open, scroller]);

  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { scroller, pathname };
    const column = pageColumn.current;
    if (before.pathname !== pathname) {
      if (scroller === "column") place.current.page = column?.scrollTop ?? 0;
      else if (scroller === "window") place.current.page = window.scrollY;
      return;
    }
    if (before.scroller === scroller) return;
    if (scroller === "column") column?.scrollTo({ top: place.current.page });
    else window.scrollTo({ top: place.current[scroller === "chat" ? "chat" : "page"] });
  }, [pageColumn, scroller, pathname]);
}

/** §1 to §3: the page as it always was until the conversation opens; then the chat column beside
 * it on a wide screen, or one pane at a time with a switch on a narrow one. The page keeps its
 * place in the tree throughout, so nothing on it loses its state when the layout changes. */
export function ConversationShell({ children }: { children: ReactNode }) {
  const t = useTranslations("conversation");
  const { open, wide, pane, activeView, searchState } = useConversation();
  const search = searchState?.[0] ?? null;
  const pathname = usePathname();
  const singlePane = open && !wide;
  const scroller: Scroller = open && wide ? "column" : singlePane && pane === "chat" ? "chat" : "window";
  const pageColumn = useRef<HTMLDivElement>(null);
  const [bidSlot, setBidSlot] = useState<HTMLElement | null>(null);
  // 059A HR-2: a change of page restores or resets the place; a layout change keeps it (059C CC-4).
  useBackScroll(pageColumn, scroller, pathname, activeView, search);
  usePageScroll(pageColumn, open, scroller, pathname);
  // 065I: mounted with the layout, so a question about a shown car is taken from the first turn.
  useShownCarAnswers();

  // 059A HR-1: the logo always lands at the top, also when the home page is already showing.
  useLayoutEffect(() => {
    if (activeView === 0) return;
    window.scrollTo({ top: 0 });
    if (pageColumn.current) pageColumn.current.scrollTop = 0;
  }, [activeView]);

  return (
    <div className={open ? SPLIT : "contents"} data-conversation={open ? "open" : undefined}>
      <BidInConversation slot={open ? bidSlot : null} />
      {open && <PaneSwitch />}
      {open && (
        <aside className={CHAT_COLUMN} aria-label={t("heading")} hidden={singlePane && pane !== "chat"} data-testid="conversation">
          <Transcript bidSlotRef={setBidSlot} />
        </aside>
      )}
      <div ref={pageColumn} className={open ? PAGE_COLUMN : "contents"} hidden={singlePane && pane !== "page"}>
        {children}
      </div>
    </div>
  );
}
