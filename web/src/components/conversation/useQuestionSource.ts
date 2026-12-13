"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { questionAnchor } from "@/components/questions/QuestionItem";
import type { Pane } from "./ConversationProvider";

/** The question a reply's sources link leads to: its car's page and the question's anchor. The
 * request holds while the page it was made on or the car's page shows, until the question shows. */
interface SourceRequest {
  route: string;
  anchor: string;
  from: string;
}

/** An address a sources link led to in this tab, for Forward to show its question again. */
interface SourceVisit {
  route: string;
  anchor: string;
  address: string;
}

/** The address a narrow screen left its chat pane from, for Back to bring the chat back. */
interface ChatReturn {
  route: string;
  address: string;
}

function currentAddress(): string {
  return window.location.pathname + window.location.search + window.location.hash;
}

function addressOf(href: string): string {
  const url = new URL(href, window.location.href);
  return url.pathname + url.search + url.hash;
}

export interface QuestionSource {
  /** The anchor of the question the page should show, once its car's page shows. */
  questionSource: string | null;
  /** CV13: a sources link to `href` was followed in this tab; the car's page should show that question. */
  showQuestionSource: (listingId: string, questionId: string, href: string) => void;
  /** The question showed, or its car no longer lists it, so nothing is left to show. */
  endQuestionSource: () => void;
}

/** CV13, §3: on a narrow screen the sources link of a question about the car on show brings its
 * Car pane forward, and Back from the question brings the chat back. Another car's link opens
 * that car's page, which shows its page pane anyway, and Back finds the chat there unchanged.
 * Forward to an address a sources link led to shows its question again, Car pane in front. */
export function useQuestionSource(
  pathname: string,
  wide: boolean,
  pane: Pane,
  setPaneOfRoute: (paneOfRoute: { route: string; pane: Pane }) => void,
): QuestionSource {
  const [request, setRequest] = useState<SourceRequest | null>(null);
  const [visits, setVisits] = useState<SourceVisit[]>([]);
  const [chatReturn, setChatReturn] = useState<ChatReturn | null>(null);
  if (request && pathname !== request.route && pathname !== request.from) setRequest(null);
  if (chatReturn && pathname !== chatReturn.route) setChatReturn(null);

  const onBackOrForward = useEffectEvent(() => {
    const address = currentAddress();
    const visit = visits.find((candidate) => candidate.address === address);
    if (visit) {
      setRequest({ route: visit.route, anchor: visit.anchor, from: pathname });
      if (!wide) setPaneOfRoute({ route: visit.route, pane: "page" });
    } else if (address === chatReturn?.address) {
      setPaneOfRoute({ route: chatReturn.route, pane: "chat" });
    }
  });
  // Added once: the router may change the page within the same popstate, and a listener
  // replaced meanwhile would miss it.
  useEffect(() => {
    const listener = () => onBackOrForward();
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, []);

  const showQuestionSource = useCallback(
    (listingId: string, questionId: string, href: string) => {
      const route = `/listings/${listingId}`;
      const visit = { route, anchor: questionAnchor(questionId), address: addressOf(href) };
      // One visit per address, as following the same link again adds no history entry.
      setVisits((current) => [...current.filter((known) => known.address !== visit.address), visit]);
      setRequest({ route, anchor: visit.anchor, from: pathname });
      if (wide || route !== pathname) return;
      const address = currentAddress();
      // Back to an earlier link's address shows its question, not the chat, so the chat that
      // link left keeps its place as the one to come back to.
      const leftEarlierLink = visits.some((known) => known.address === address);
      if (pane === "chat" && address !== visit.address && !leftEarlierLink) setChatReturn({ route, address });
      setPaneOfRoute({ route, pane: "page" });
    },
    [pathname, wide, pane, visits, setPaneOfRoute],
  );
  const endQuestionSource = useCallback(() => setRequest(null), []);

  return { questionSource: request?.route === pathname ? request.anchor : null, showQuestionSource, endQuestionSource };
}

/** CV13: once the page is on screen and the car's list holds the requested question, it
 * scrolls into view and takes focus. Focus moves too because the link that asked for it may
 * have just been hidden with the chat pane. A question the list no longer holds, removed
 * meanwhile, ends the request, so nothing jumps to it later. */
export function useRevealQuestionSource(anchor: string | null, listed: boolean, pageShown: boolean, onEnd: () => void): void {
  useEffect(() => {
    if (!anchor) return;
    if (!listed) {
      onEnd();
      return;
    }
    const question = document.getElementById(anchor);
    if (!pageShown || !question) return;
    question.scrollIntoView({ block: "start" });
    question.focus({ preventScroll: true });
    onEnd();
  }, [anchor, listed, pageShown, onEnd]);
}
