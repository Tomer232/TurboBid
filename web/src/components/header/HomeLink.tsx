"use client";

import type { MouseEvent, ReactNode } from "react";
import { useConversation } from "@/components/conversation/ConversationProvider";
import { Link } from "@/i18n/navigation";

/** A click the browser handles itself: another button, or a modifier for a new tab or window. */
export function opensElsewhere(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/** 059A HR-1, 065A: the click handler of a link home that also clears the active view. */
export function useHomeReset(): (event: MouseEvent<HTMLAnchorElement>) => void {
  const { resetActiveView } = useConversation();
  return (event) => {
    if (event.defaultPrevented || opensElsewhere(event)) return;
    resetActiveView();
  };
}

/** 059A HR-1, HR-2: a real link home, in the current language, with no query or hash. In this
 * tab it also clears the active view, so the home page opens on live auctions even when it is
 * already showing. A new tab, or a page without scripts, just opens the home page. */
export function HomeLink({ className, children }: { className: string; children: ReactNode }) {
  const onClick = useHomeReset();

  return (
    <Link href="/" lang="en" dir="ltr" className={className} onClick={onClick}>
      {children}
    </Link>
  );
}
