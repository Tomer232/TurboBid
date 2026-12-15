"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import { useCarTurnHandler, type CarTurn } from "@/components/conversation/car-references";
import { useConversation } from "@/components/conversation/ConversationProvider";
import { useSession } from "@/components/session/SessionProvider";
import type { ShownCarTurn } from "@/lib/conversation";
import { askAboutCar, readComparedCars } from "./ask-car";

/** Turns whose reply is on its way, by id, so neither a second delivery nor a second Try again
 * sends anything more. Turn ids are unique within the tab. */
const inFlight = new Set<string>();

/** A reply the buyer may ask for again: no question was stored for it. */
export function canRetry(turn: ShownCarTurn): boolean {
  if (turn.route !== "ask" || !turn.answer) return false;
  const { answer } = turn;
  if (answer.listing === null) return answer.problem.status !== 404;
  return answer.outcome.kind === "private" && answer.outcome.outcome === "failed";
}

/** Reads the reply to `turn` and fills that turn with it, and nothing else: a reply that comes
 * late lands on its own turn, never on the focus, the results or a later turn. After sign-out the
 * conversation it belonged to is gone, and the reply with it. */
export function useShownCarReply(): (turn: ShownCarTurn) => void {
  const { updateTurn } = useConversation();
  const { user, accountSignal } = useSession();
  const activeAccount = useRef(user?.id);
  useLayoutEffect(() => {
    activeAccount.current = user?.id;
    return () => { activeAccount.current = undefined; };
  }, [user?.id]);

  return useCallback((turn: ShownCarTurn) => {
    if (inFlight.has(turn.id)) return;
    inFlight.add(turn.id);
    const fill = (change: Partial<ShownCarTurn>) => {
      inFlight.delete(turn.id);
      updateTurn(turn.id, (current) => (current.kind === "shown_car" ? ({ ...current, ...change } as ShownCarTurn) : current));
    };
    if (turn.route === "ask") {
      updateTurn(turn.id, (current) => (current.kind === "shown_car" && current.route === "ask" ? { ...current, answer: null } : current));
      const stillCurrent = () => !accountSignal?.aborted && activeAccount.current === user?.id;
      void askAboutCar(turn.listingIds[0], turn.text, user, stillCurrent).then((answer) => fill({ answer }));
    } else {
      void readComparedCars(turn.listingIds).then((comparison) => fill({ comparison }));
    }
  }, [updateTurn, user, accountSignal]);
}

function shownCarTurnOf({ route, listingIds, words, turnId }: CarTurn): ShownCarTurn | null {
  const base = { kind: "shown_car" as const, id: turnId, text: words, listingIds: [...listingIds] };
  if (route === "ask" && listingIds.length === 1) return { ...base, route, answer: null };
  if (route === "compare" && listingIds.length >= 2) return { ...base, route, comparison: null };
  return null;
}

/** 065I: takes 065H's question and comparison turns about cars on screen. Each becomes a turn of
 * the conversation, which opens beside the results with it, and is answered there. */
export function useShownCarAnswers(): void {
  const { addTurn } = useConversation();
  const reply = useShownCarReply();
  useCarTurnHandler(["ask", "compare"], (carTurn) => {
    const turn = shownCarTurnOf(carTurn);
    if (!turn) return;
    addTurn(turn);
    reply(turn);
  });
}
