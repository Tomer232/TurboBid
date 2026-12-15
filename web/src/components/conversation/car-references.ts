"use client";

import { useEffect, useRef } from "react";
import type { ComparedCar } from "@/lib/conversation";
import type { PublicCarFacts } from "@/lib/references/resolve-cars";
import {
  INITIAL_REFERENCE_STATE,
  chooseListing,
  isCurrentReply,
  routeTurn,
  startExploration,
  type CarIntent,
  type ReferenceState,
  type RoutingDecision,
} from "@/lib/references/route-turn";
import { useConversation } from "./ConversationProvider";
import type { TurnView } from "./turn-views";
import type { WorkspaceEvents } from "./workspace-events";

/** 065H: a buyer turn about cars on screen, settled to the cars it means. */
export type CarTurn = RoutingDecision & { route: CarIntent };

/** Takes a car turn: answers it (065I) or opens its bid (065J). `isCurrent` turns false once the
 * buyer searches again, presses Buy, signs out or leaves; a reply after that is dropped. */
export type CarTurnHandler = (turn: CarTurn, isCurrent: () => boolean) => void;

/** Why what was being explored ended: Buy, Sell, a new search, leaving for another part of the
 * site, or the buyer closing a clarification (which ends only its choice). Signing out needs no
 * reason: it remounts the conversation, and with it every follower and these references. */
export type EndReason = "buy" | "sell" | "search" | "navigation" | "close";

/** For 065J: follows the conversation without taking its turns. */
export interface CarTurnFollower {
  /** A typed reply, offered before it is routed; true when it was this follower's (an amount it
   * asked for), so it is not routed at all. */
  takeTypedReply?: (words: string, turnId: string) => boolean;
  /** Every routing decision, clarifications and searches included, before its turn is handed on. */
  followDecision?: (decision: RoutingDecision) => void;
  end?: (reason: EndReason) => void;
}

/** The reference state of one buyer conversation and the handlers of its car turns. One per
 * conversation provider, so signing out, which remounts the provider, starts from nothing. */
export class CarReferences {
  private state: ReferenceState = INITIAL_REFERENCE_STATE;
  private readonly handlers = new Map<CarIntent, CarTurnHandler>();
  private readonly followers = new Set<CarTurnFollower>();

  constructor(workspace: WorkspaceEvents) {
    workspace.subscribe((event) => {
      if (event.kind === "buy" || event.kind === "sell") this.startOver(event.kind);
    });
  }

  /** True when a follower took the typed words as its own reply. */
  takeTypedReply(words: string, turnId: string): boolean {
    return [...this.followers].some((follower) => follower.takeTypedReply?.(words, turnId) ?? false);
  }

  /** Routes the turn sent with `view` and keeps what it settled for the next one. */
  route(turnId: string, words: string, view: TurnView, viewedCars: readonly ComparedCar[]): RoutingDecision {
    return this.settle(routeTurn(this.state, { turnId, words, view, facts: factsOf(viewedCars) }));
  }

  /** The buyer clicked one of a clarification's cars; `available` are the cars still live on the page. */
  choose(turnId: string, listingId: string, available: readonly string[]): RoutingDecision {
    return this.settle(chooseListing(this.state, { turnId, listingId, available }));
  }

  /** The buyer closed a clarification without choosing: its question is dropped. */
  dropChoice(): void {
    this.state = { ...this.state, pending: null };
    this.endFor("close");
  }

  /** Buy, Sell, a search or leaving for another part of the site. */
  startOver(reason: EndReason): void {
    this.state = startExploration(this.state);
    this.endFor(reason);
  }

  private settle(routed: { decision: RoutingDecision; state: ReferenceState }): RoutingDecision {
    const { route } = routed.decision;
    this.state = routed.state;
    // Buy, the other way a new exploration starts, ended it already when it was pressed.
    if (route === "find" || route === "sell") this.endFor(route === "sell" ? "sell" : "search");
    for (const follower of this.followers) follower.followDecision?.(routed.decision);
    return routed.decision;
  }

  private endFor(reason: EndReason): void {
    for (const follower of this.followers) follower.end?.(reason);
  }

  follow(follower: CarTurnFollower): () => void {
    this.followers.add(follower);
    return () => {
      this.followers.delete(follower);
    };
  }

  isCurrent(decision: RoutingDecision): () => boolean {
    return () => isCurrentReply(this.state, decision);
  }

  /** Someone takes turns of this intent: a clarification for it may be offered. */
  takes(intent: CarIntent): boolean {
    return this.handlers.has(intent);
  }

  /** Hands the turn to its handler, once; false when none takes it, so nothing was done. */
  deliver(decision: RoutingDecision): boolean {
    const { route } = decision;
    if (route !== "ask" && route !== "compare" && route !== "bid") return false;
    const handler = this.handlers.get(route);
    handler?.({ ...decision, route }, this.isCurrent(decision));
    return Boolean(handler);
  }

  /** `handler` takes the turns of `intents` until the returned function is called; it replaces
   * any earlier handler of those intents, so each turn has exactly one taker. */
  handle(intents: readonly CarIntent[], handler: CarTurnHandler): () => void {
    for (const intent of intents) this.handlers.set(intent, handler);
    return () => {
      for (const intent of intents) if (this.handlers.get(intent) === handler) this.handlers.delete(intent);
    };
  }
}

const referencesOfConversation = new WeakMap<WorkspaceEvents, CarReferences>();

export function carReferencesOf(workspace: WorkspaceEvents): CarReferences {
  let references = referencesOfConversation.get(workspace);
  if (!references) {
    references = new CarReferences(workspace);
    referencesOfConversation.set(workspace, references);
  }
  return references;
}

export function useCarReferences(): CarReferences {
  return carReferencesOf(useConversation().workspace);
}

/** For 065I (`["ask", "compare"]`) and 065J (`["bid"]`): take the car turns of these intents
 * while the calling component is mounted. The latest `handler` is called, so it may close over
 * the component's current state. */
export function useCarTurnHandler(intents: readonly CarIntent[], handler: CarTurnHandler): void {
  const references = useCarReferences();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  const key = intents.join(" ");
  useEffect(() => {
    const taken = key.split(" ") as CarIntent[];
    return references.handle(taken, (turn, isCurrent) => latest.current(turn, isCurrent));
  }, [references, key]);
}

/** For 065J: follow the conversation while the calling component is mounted. The latest
 * `follower` is called. */
export function useCarTurnFollower(follower: CarTurnFollower): void {
  const references = useCarReferences();
  const latest = useRef(follower);
  useEffect(() => {
    latest.current = follower;
  });
  useEffect(
    () => references.follow({
      takeTypedReply: (words, turnId) => latest.current.takeTypedReply?.(words, turnId) ?? false,
      followDecision: (decision) => latest.current.followDecision?.(decision),
      end: (reason) => latest.current.end?.(reason),
    }),
    [references],
  );
}

/** What the cars the buyer opened add to their cards: their names in both languages and a
 * photo colour their colour check found in conflict with the registry. */
function factsOf(viewedCars: readonly ComparedCar[]): Map<string, PublicCarFacts> {
  return new Map(viewedCars.map((car) => [
    car.listingId,
    { listingId: car.listingId, aliases: car.names, photoColour: car.conflictingPhotoColour ?? null },
  ]));
}

/** Home and car pages keep the exploration; any other page ends it. */
export function keepsExploration(pathname: string): boolean {
  const path = pathname.replace(/^\/(?:en|he)(?=\/|$)/u, "") || "/";
  return path === "/" || /^\/listings\/[^/]+$/u.test(path);
}
