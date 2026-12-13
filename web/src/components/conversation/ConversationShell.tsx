"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { useConversation, type Pane } from "./ConversationProvider";
import { Transcript } from "./Transcript";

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

/** Which scroller shows what: the window shows the page or, on a narrow screen, the chat pane;
 * on a wide one the page scrolls in its own column. */
type Scroller = "window" | "chat" | "column";

/** §3, 059C CC-4: the page and the chat pane each keep their place when the conversation opens,
 * closes or switches panes, so a toggle never jumps to the top. A new page starts at the top. */
function usePageScroll(scroller: Scroller, pathname: string): RefObject<HTMLDivElement | null> {
  const pageColumn = useRef<HTMLDivElement>(null);
  const place = useRef({ page: 0, chat: 0 });
  const shown = useRef({ scroller, pathname });

  // A layout effect, so a scroll the browser clamps during the change is never recorded.
  useLayoutEffect(() => {
    const column = pageColumn.current;
    const record = () => {
      if (scroller === "column") place.current.page = column?.scrollTop ?? 0;
      else place.current[scroller === "chat" ? "chat" : "page"] = window.scrollY;
    };
    const target = scroller === "column" ? column : window;
    target?.addEventListener("scroll", record, { passive: true });
    return () => target?.removeEventListener("scroll", record);
  }, [scroller]);

  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { scroller, pathname };
    const column = pageColumn.current;
    if (before.pathname !== pathname) {
      // Next manages the window, but this layout's page scroller survives route changes.
      place.current.page = 0;
      if (scroller === "column" && column && !window.location.hash) column.scrollTop = 0;
      return;
    }
    if (before.scroller === scroller) return;
    if (scroller === "column" && column) column.scrollTop = place.current.page;
    else window.scrollTo({ top: place.current[scroller === "chat" ? "chat" : "page"] });
  }, [scroller, pathname]);

  return pageColumn;
}

/** §1 to §3: the page as it always was until the conversation opens; then the chat column beside
 * it on a wide screen, or one pane at a time with a switch on a narrow one. The page keeps its
 * place in the tree throughout, so nothing on it loses its state when the layout changes. */
export function ConversationShell({ children }: { children: ReactNode }) {
  const t = useTranslations("conversation");
  const { open, wide, pane } = useConversation();
  const pathname = usePathname();
  const singlePane = open && !wide;
  const pageColumn = usePageScroll(open && wide ? "column" : singlePane && pane === "chat" ? "chat" : "window", pathname);

  return (
    <div className={open ? SPLIT : "contents"} data-conversation={open ? "open" : undefined}>
      {open && <PaneSwitch />}
      {open && (
        <aside className={CHAT_COLUMN} aria-label={t("heading")} hidden={singlePane && pane !== "chat"} data-testid="conversation">
          <Transcript />
        </aside>
      )}
      <div ref={pageColumn} className={open ? PAGE_COLUMN : "contents"} hidden={singlePane && pane !== "page"}>
        {children}
      </div>
    </div>
  );
}
