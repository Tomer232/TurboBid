"use client";

import { useLocale } from "next-intl";
import { useEffect, useRef } from "react";
import { DIRECTIONS, type Locale } from "@/i18n/routing";
import type { Search, Subject } from "@/lib/conversation";
import { useConversation } from "./ConversationProvider";
import { currentListedResults, recordTurnView, type TurnContext } from "./turn-views";

/** The search's cars in its order, shown or not; for a search narrowed by filters, the cars its
 * list has loaded. */
function activeResults(search: Search | null): readonly string[] {
  if (search?.kind === "narrowed") return currentListedResults();
  if (search?.kind !== "found") return [];
  return [...search.answer.results, ...search.answer.more].map(({ listing }) => listing.id);
}

function contextOf(search: Search | null, subject: Subject | null): TurnContext {
  return {
    activeResults: activeResults(search),
    focusedListingId: subject?.kind === "listing" ? subject.listingId : null,
  };
}

/** 065G: records the cars in view for each turn the buyer sends, at the synchronous submit
 * signal, before the layout opens the conversation. */
export function useTurnViewCapture(): void {
  const { workspace, searchState, subject } = useConversation();
  const search = searchState?.[0] ?? null;
  const direction = DIRECTIONS[useLocale() as Locale];
  // Read at the instant of sending: a list's later pages load without any of these changing.
  const latest = useRef({ search, subject, direction });
  useEffect(() => {
    latest.current = { search, subject, direction };
  }, [search, subject, direction]);

  useEffect(
    () =>
      workspace.subscribe((event) => {
        if (event.kind !== "submit") return;
        const { search: shown, subject: page, direction: reading } = latest.current;
        const sent = { turnId: event.turnId, viewGeneration: event.viewGeneration, direction: reading };
        recordTurnView(sent, contextOf(shown, page));
      }),
    [workspace],
  );
}
