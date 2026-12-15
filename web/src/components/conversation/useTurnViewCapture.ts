"use client";

import { useLocale } from "next-intl";
import { useEffect, useRef } from "react";
import { DIRECTIONS, type Locale } from "@/i18n/routing";
import type { Search, Subject } from "@/lib/conversation";
import { useConversation } from "./ConversationProvider";
import { recordTurnView, resetTurnViews, type TurnContext } from "./turn-views";

/** The search's cars in its order, shown or not. A search narrowed by filters holds none. */
function activeResults(search: Search | null): string[] {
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
 * signal, before the layout opens the conversation; Buy forgets them. */
export function useTurnViewCapture(): void {
  const { workspace, searchState, subject } = useConversation();
  const search = searchState?.[0] ?? null;
  const direction = DIRECTIONS[useLocale() as Locale];
  const context = useRef(contextOf(search, subject));
  const reading = useRef(direction);
  useEffect(() => {
    context.current = contextOf(search, subject);
    reading.current = direction;
  }, [search, subject, direction]);

  useEffect(
    () =>
      workspace.subscribe((event) => {
        if (event.kind === "buy") resetTurnViews();
        if (event.kind !== "submit") return;
        const sent = { turnId: event.turnId, viewGeneration: event.viewGeneration, direction: reading.current };
        recordTurnView(sent, context.current);
      }),
    [workspace],
  );
}
