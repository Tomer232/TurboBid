"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useConversation, type Pane } from "./ConversationProvider";
import { Transcript } from "./Transcript";
import { useBackScroll } from "./useBackScroll";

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

/** §3: each pane keeps its own place in the window while the other shows. */
function usePaneScroll(active: boolean, pane: Pane): void {
  const scrollOfPane = useRef<Record<Pane, number>>({ chat: 0, page: 0 });
  const shown = useRef(pane);

  useLayoutEffect(() => {
    if (!active || shown.current === pane) return;
    scrollOfPane.current[shown.current] = window.scrollY;
    shown.current = pane;
    window.scrollTo({ top: scrollOfPane.current[pane] });
  }, [active, pane]);
}

/** §1 to §3: the page as it always was until the conversation opens; then the chat column beside
 * it on a wide screen, or one pane at a time with a switch on a narrow one. The page keeps its
 * place in the tree throughout, so nothing on it loses its state when the layout changes. */
export function ConversationShell({ children }: { children: ReactNode }) {
  const t = useTranslations("conversation");
  const { open, wide, pane, activeView, searchState } = useConversation();
  const search = searchState?.[0] ?? null;
  const pathname = usePathname();
  const pageColumn = useRef<HTMLDivElement>(null);
  const singlePane = open && !wide;
  usePaneScroll(singlePane, pane);

  // The page column starts at the top when the conversation opens beside it.
  useLayoutEffect(() => {
    if (open && wide && !window.location.hash && pageColumn.current) pageColumn.current.scrollTop = 0;
  }, [open, wide]);
  // Next manages the window, but this layout's page scroller survives route changes.
  useBackScroll(pageColumn, open && wide, pathname, activeView, search);

  // 059A HR-1: the logo always lands at the top, also when the home page is already showing.
  useLayoutEffect(() => {
    if (activeView === 0) return;
    window.scrollTo({ top: 0 });
    if (pageColumn.current) pageColumn.current.scrollTop = 0;
  }, [activeView]);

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
