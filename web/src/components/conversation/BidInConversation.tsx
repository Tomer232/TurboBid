"use client";

import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ConversationBid } from "@/components/auction/chat-bid/ConversationBid";
import { useCarTurnFollower } from "./car-references";
import { useConversation } from "./ConversationProvider";

/** 065J in the conversation: the one bid taker stays mounted with the shell, so a bid in progress
 * keeps its state while the conversation is closed, and shows at the end of the transcript, in
 * `slot`, while it is open. A bid turn opens the conversation, chat first on a narrow screen. */
export function BidInConversation({ slot }: { slot: HTMLElement | null }) {
  const { setCollapsed, wide, setPane } = useConversation();
  // A detached element until the transcript shows; none on the server, where nothing is bid.
  const [host] = useState(() => (typeof document === "undefined" ? null : document.createElement("div")));
  useLayoutEffect(() => {
    if (slot && host) slot.appendChild(host);
  }, [slot, host]);

  useCarTurnFollower({
    followDecision: (decision) => {
      if (decision.route !== "bid") return;
      setCollapsed(false);
      if (!wide) setPane("chat");
    },
  });
  return host && createPortal(<ConversationBid />, host);
}
