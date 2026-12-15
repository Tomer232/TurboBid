"use client";

import { useCarTurnFollower, useCarTurnHandler, type EndReason } from "@/components/conversation/car-references";
import { useConversation } from "@/components/conversation/ConversationProvider";
import { usePathname } from "@/i18n/navigation";
import type { CarIntent } from "@/lib/references/route-turn";
import { ChatBidTurn } from "./ChatBidTurn";
import type { Ending } from "./chat-bid-state";
import { useChatBid } from "./useChatBid";

const BID: readonly CarIntent[] = ["bid"];

/** What ends the bid in progress when 065H ends an exploration. Closing a clarification ends
 * only its choice, and a bid never waits on one: it was dropped when the choice was offered. */
const ENDING_OF: Record<EndReason, Ending | null> = {
  buy: "buy",
  sell: "new_search",
  search: "new_search",
  navigation: "closed_view",
  close: null,
};

const CAR_PAGE = /^\/listings\/([0-9a-f-]{36})$/iu;

/** 065J: the conversation's one taker of bid turns, and the bid it shows inline. Mounted once
 * inside the conversation provider; 065I places it in the transcript. */
export function ConversationBid() {
  const returnListingId = CAR_PAGE.exec(usePathname())?.[1] ?? null;
  const { setCollapsed, wide, setPane } = useConversation();
  function showBid() {
    setCollapsed(false);
    if (!wide) setPane("chat");
  }
  const bid = useChatBid({ returnListingId, onReturned: showBid });
  useCarTurnHandler(BID, (turn) => {
    showBid();
    bid.startBid(turn);
  });
  useCarTurnFollower({
    takeTypedReply: (words) => bid.takeAmountReply(words),
    followDecision: (decision) => bid.followDecision(decision),
    end: (reason) => {
      const ending = ENDING_OF[reason];
      if (ending !== null) bid.end(ending);
    },
  });
  return <ChatBidTurn bid={bid} />;
}
