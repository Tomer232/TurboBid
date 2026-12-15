"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import type { RoutingDecision } from "@/lib/references/route-turn";
import { askAboutCar, readComparedCars, type CarAnswer, type CarComparison } from "./ask-car";

/** The part of a 065H decision this consumer acts on. */
export type CarDecision = Pick<RoutingDecision, "listingIds" | "words" | "turnId" | "explorationId"> & {
  route: "ask" | "compare";
};

/** One turn about shown cars, and its reply once it comes; null while it is on its way. */
export type CarTurn =
  | { route: "ask"; decision: CarDecision; answer: CarAnswer | null }
  | { route: "compare"; decision: CarDecision; comparison: CarComparison | null };

export interface CarAnswers {
  /** Each started turn by its id. */
  turns: ReadonlyMap<string, CarTurn>;
  /** Starts the reply to a 065H `ask` (one car) or `compare` (two or more) decision, once per
   * turn. False, and nothing sent, for any other decision or a turn already started. */
  consume: (decision: RoutingDecision) => boolean;
  /** Asks again for a turn whose car could not be read or whose answer could not be prepared. */
  retry: (turnId: string) => void;
}

function isCarDecision(decision: RoutingDecision): decision is RoutingDecision & CarDecision {
  if (decision.route === "ask") return decision.listingIds.length === 1;
  return decision.route === "compare" && decision.listingIds.length >= 2;
}

/** A reply the buyer may ask for again: no question was stored for it. */
export function canRetry(turn: CarTurn): boolean {
  if (turn.route !== "ask" || !turn.answer) return false;
  const { answer } = turn;
  if (answer.listing === null) return answer.problem.status !== 404;
  return answer.outcome.kind === "private" && answer.outcome.outcome === "failed";
}

/** 065I: the replies to turns about cars on screen. Each reply belongs to the turn it was asked
 * for, by id: one that comes late fills that turn and nothing else, never the focus, the shown
 * results or a later turn. Replies that come back after the conversation is gone are dropped. */
export function useCarAnswers(): CarAnswers {
  const { user } = useSession();
  const userRef = useRef(user);
  const [turns, setTurns] = useState<ReadonlyMap<string, CarTurn>>(() => new Map());
  const started = useRef(new Set<string>());
  const inFlight = useRef(new Set<string>());
  const mounted = useRef(true);

  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const settle = useCallback((turn: CarTurn) => {
    inFlight.current.delete(turn.decision.turnId);
    if (!mounted.current) return;
    setTurns((current) => new Map(current).set(turn.decision.turnId, turn));
  }, []);

  const run = useCallback((decision: CarDecision) => {
    inFlight.current.add(decision.turnId);
    if (decision.route === "ask") {
      setTurns((current) => new Map(current).set(decision.turnId, { route: "ask", decision, answer: null }));
      void askAboutCar(decision.listingIds[0], decision.words, userRef.current).then((answer) => settle({ route: "ask", decision, answer }));
    } else {
      setTurns((current) => new Map(current).set(decision.turnId, { route: "compare", decision, comparison: null }));
      void readComparedCars(decision.listingIds).then((comparison) => settle({ route: "compare", decision, comparison }));
    }
  }, [settle]);

  const consume = useCallback((decision: RoutingDecision) => {
    if (!isCarDecision(decision) || started.current.has(decision.turnId)) return false;
    started.current.add(decision.turnId);
    const { route, listingIds, words, turnId, explorationId } = decision;
    run({ route, listingIds: [...listingIds], words, turnId, explorationId });
    return true;
  }, [run]);

  const retry = useCallback((turnId: string) => {
    const turn = turns.get(turnId);
    if (!turn || inFlight.current.has(turnId) || !canRetry(turn)) return;
    run(turn.decision);
  }, [turns, run]);

  return { turns, consume, retry };
}
