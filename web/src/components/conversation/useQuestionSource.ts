"use client";

import { useCallback, useEffect, useState } from "react";
import { questionAnchor } from "@/components/questions/QuestionItem";
import type { Pane } from "./ConversationProvider";

/** The question a reply's sources link leads to: its car's page and the question's anchor. The
 * request holds while the page it was made on or the car's page shows, until the question shows. */
interface SourceRequest {
  route: string;
  anchor: string;
  from: string;
}

/** The address a narrow screen left its chat pane from, for Back to bring the chat back. */
interface ChatReturn {
  route: string;
  address: string;
}

function currentAddress(): string {
  return window.location.pathname + window.location.search + window.location.hash;
}

export interface QuestionSource {
  /** The anchor of the question the page should show, once its car's page shows. */
  questionSource: string | null;
  /** CV13: a sources link was followed in this tab; the car's page should show that question. */
  showQuestionSource: (listingId: string, questionId: string) => void;
  questionSourceShown: () => void;
}

/** CV13, §3: on a narrow screen the sources link of a question about the car on show brings its
 * Car pane forward, and Back from the question brings the chat back. Another car's link opens
 * that car's page, which shows its page pane anyway, and Back finds the chat there unchanged. */
export function useQuestionSource(
  pathname: string,
  wide: boolean,
  pane: Pane,
  setPaneOfRoute: (paneOfRoute: { route: string; pane: Pane }) => void,
): QuestionSource {
  const [request, setRequest] = useState<SourceRequest | null>(null);
  const [chatReturn, setChatReturn] = useState<ChatReturn | null>(null);
  if (request && pathname !== request.route && pathname !== request.from) setRequest(null);
  if (chatReturn && pathname !== chatReturn.route) setChatReturn(null);

  useEffect(() => {
    if (!chatReturn) return;
    const onBackOrForward = () => {
      if (currentAddress() !== chatReturn.address) return;
      setChatReturn(null);
      setPaneOfRoute({ route: chatReturn.route, pane: "chat" });
    };
    window.addEventListener("popstate", onBackOrForward);
    return () => window.removeEventListener("popstate", onBackOrForward);
  }, [chatReturn, setPaneOfRoute]);

  const showQuestionSource = useCallback(
    (listingId: string, questionId: string) => {
      const route = `/listings/${listingId}`;
      setRequest({ route, anchor: questionAnchor(questionId), from: pathname });
      if (wide || route !== pathname) return;
      if (pane === "chat") setChatReturn({ route, address: currentAddress() });
      setPaneOfRoute({ route, pane: "page" });
    },
    [pathname, wide, pane, setPaneOfRoute],
  );
  const questionSourceShown = useCallback(() => setRequest(null), []);

  return { questionSource: request?.route === pathname ? request.anchor : null, showQuestionSource, questionSourceShown };
}

/** CV13: once the page is on screen, the requested question scrolls into view and takes focus,
 * as soon as it is on the page. Focus moves too because the link that asked for it may have
 * just been hidden with the chat pane. */
export function useRevealQuestionSource(anchor: string | null, pageShown: boolean, onShown: () => void): void {
  useEffect(() => {
    if (!anchor || !pageShown) return;
    const reveal = (): boolean => {
      const question = document.getElementById(anchor);
      if (!question) return false;
      question.scrollIntoView({ block: "start" });
      question.focus({ preventScroll: true });
      onShown();
      return true;
    };
    if (reveal()) return;
    const observer = new MutationObserver(() => {
      if (reveal()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [anchor, pageShown, onShown]);
}
