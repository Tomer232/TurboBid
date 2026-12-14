"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { ReturnLink } from "@/components/auth/ReturnLink";
import { ChatBar } from "@/components/chat/ChatBar";
import { useComposerNotice } from "@/components/chat/useComposerNotice";
import { newTurnId, useConversation } from "@/components/conversation/ConversationProvider";
import { ComparisonReply } from "@/components/conversation/TurnReply";
import { useSession } from "@/components/session/SessionProvider";
import { useReturnedIntent } from "@/components/session/useReturnedIntent";
import { askQuestion } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { AuctionAnswer, Problem, QuestionOut, UserOut } from "@/lib/api/types";
import { comparisonIntent, type ComparisonTurn, type QuestionTurn } from "@/lib/conversation";
import { QUESTION_LIMITS, textProblem } from "@/lib/question-text";
import { AuctionReply } from "./AuctionReply";
import { AnswerCard } from "./AnswerCard";
import { QuestionProblemText } from "./QuestionProblem";

/** A question the public list never shows: it is answered to the asker only, in the card. */
type PrivateOutcome = "declined" | "failed";

/** What the thin card above the bar holds (CB-7, CP-13, CP-14). */
type Notice =
  | { kind: "text"; problemKey: string }
  | { kind: "unclear" }
  | { kind: "sign_in"; text: string }
  | { kind: "returned" }
  | { kind: "return_expired" }
  | { kind: "refused"; problem: Problem }
  | { kind: "private"; outcome: PrivateOutcome }
  | { kind: "auction"; answer: AuctionAnswer; text: string }
  | { kind: "answer"; question: QuestionOut }
  | { kind: "comparison"; turn: ComparisonTurn };

function isPrivateOutcome(status: QuestionOut["status"]): status is PrivateOutcome {
  return status === "declined" || status === "failed";
}

/** The `field_errors` key of a refusal about the text itself, if it is one. */
function textErrorOf(problem: Problem): string | undefined {
  return problem.errors?.find((fieldError) => fieldError.field === "text")?.message;
}

interface NoticeContentProps {
  notice: Notice;
  listingId: string;
  onGoogleSignIn: (user: UserOut) => void;
}

function NoticeContent({ notice, listingId, onGoogleSignIn }: NoticeContentProps) {
  const t = useTranslations("questions");
  const auth = useTranslations("auth");
  const locale = useLocale();
  const conversation = useTranslations("conversation");
  const fieldErrors = useTranslations("field_errors");
  switch (notice.kind) {
    case "text":
      return fieldErrors(fieldErrors.has(notice.problemKey) ? notice.problemKey : "invalid");
    case "unclear":
      return <p role="alert">{conversation("comparison_unclear")}</p>;
    case "sign_in": {
      // 056 Demo B: the typed question comes back in the bar after sign-in, never sent.
      const text = notice.text.trim();
      const intent = text ? ({ action: "publish_question", locale, listing_id: listingId, text } as const) : null;
      return (
        <div className="flex flex-col gap-3">
          <p role="alert">
            <ReturnLink intent={intent} next={`/listings/${listingId}`}>
              {t("sign_in_to_ask")}
            </ReturnLink>
          </p>
          <GoogleButton onSignedIn={onGoogleSignIn} />
        </div>
      );
    }
    case "returned":
      return <p role="status">{t("return_review")}</p>;
    case "return_expired":
      return <p role="status">{auth("return_expired")}</p>;
    case "refused":
      return <QuestionProblemText problem={notice.problem} />;
    case "private":
      return (
        <p data-outcome={notice.outcome}>
          {t(notice.outcome)}
        </p>
      );
    case "auction":
      return <AuctionReply answer={notice.answer} text={notice.text} />;
    case "answer":
      return <AnswerCard question={notice.question} />;
    case "comparison":
      return <ComparisonReply turn={notice.turn} />;
  }
}

interface AskBarProps {
  listingId: string;
  /** The car's public title, for the buyer's conversation (spec 049 §5). */
  title: string;
  onAsked: (question: QuestionOut) => void;
}

/** The bar on screen, which takes what comes back for a question sent before it remounted. */
interface MountedBar {
  setText: Dispatch<SetStateAction<string>>;
  setPending: (pending: boolean) => void;
  showReply: (reply: Notice) => void;
  onAsked: (question: QuestionOut) => void;
}

/** 059J J4: what the bar holds for one visit to a car. A language switch remounts the page within
 * the visit, and the new bar carries on with the same draft and the same question on its way, so
 * that question still locks the bar and its reply arrives once. Leaving the car's page ends the
 * visit, and a reply that comes back after that shows nowhere on the page (spec 049 §6). It lives
 * in the tab's memory only, under the conversation's visit, which ends with the account too. */
class ListingComposer {
  text = "";
  pending = false;
  /** The bar on screen, or null between a remount's two bars and after the buyer left. */
  bar: MountedBar | null = null;

  constructor(readonly listingId: string) {}

  /** Keeps the bar's draft and lock for a bar that remounts in its place. */
  keep(text: string, pending: boolean): void {
    this.text = text;
    this.pending = pending;
  }

  /** The bar on screen from now on; the returned function lets it go. */
  attach(bar: MountedBar): () => void {
    this.bar = bar;
    return () => {
      if (this.bar === bar) this.bar = null;
    };
  }

  /** The question came back: unlock the bar, and empty it of the sent text when `delivered`,
   * unless a new question was typed meanwhile. */
  settle(sentText: string, delivered: boolean): void {
    this.pending = false;
    this.bar?.setPending(false);
    if (!delivered) return;
    if (this.text === sentText) this.text = "";
    this.bar?.setText((current) => (current === sentText ? "" : current));
  }
}

const composersOfVisits = new WeakMap<object, ListingComposer>();

function composerFor(visit: object | null, listingId: string): ListingComposer {
  const kept = visit && composersOfVisits.get(visit);
  if (kept?.listingId === listingId) return kept;
  const composer = new ListingComposer(listingId);
  if (visit) composersOfVisits.set(visit, composer);
  return composer;
}

/** CP-13, CP-14, Q-1.a: the car page's chat bar. It sends the question to the listing's
 * questions route and shows the answer in the thin card; a published answer also joins the
 * Q&A list. A signed-out visitor is asked to sign in first. The text stays in the bar after a
 * refusal and leaves it once the question is answered, unless a new one was typed meanwhile.
 * Spec 049: each question is a turn of the buyer's conversation, bound to this listing; the
 * question is sent exactly as typed, with nothing from earlier turns. An explicit comparison
 * is answered privately in the conversation and never sent. */
export function AskBar({ listingId, title, onAsked }: AskBarProps) {
  const t = useTranslations("questions");
  const { user, setUser } = useSession();
  const conversation = useConversation();
  const [composer] = useState(() => composerFor(conversation.pageVisit, listingId));
  const [text, setText] = useState(composer.text);
  const [pending, setPending] = useState(composer.pending);
  const { notice, setNotice, error } = useComposerNotice<Notice>(
    (item) => item.kind === "text" || item.kind === "refused" || (item.kind === "private" && item.outcome === "failed"),
  );

  const keepForAccount = useReturnedIntent("publish_question", `/listings/${listingId}`, {
    onReturned(redeemed) {
      if (redeemed.kind === "expired") {
        setNotice({ kind: "return_expired" });
        return;
      }
      setText(redeemed.intent.text ?? "");
      setNotice({ kind: "returned" });
    },
    // The question belonged to the account that signed in: nobody else sees it.
    onOwnerLeft() {
      setText("");
      setNotice(null);
    },
  });

  /** Google's window signed the visitor in on this page: the question is still in the bar, now
   * the account's, so it leaves with that account. */
  function signedInWithGoogle(signedIn: UserOut) {
    keepForAccount(signedIn.id);
    setUser(signedIn);
    setNotice({ kind: "returned" });
  }

  useEffect(() => composer.keep(text, pending), [composer, text, pending]);

  const inConversation = conversation.composerSlot !== null;
  useEffect(() => {
    /** The reply in the thin card, unless the conversation beside the bar shows it. */
    function showReply(reply: Notice) {
      if (inConversation && (reply.kind === "auction" || reply.kind === "answer" || reply.kind === "private")) return;
      setNotice(reply);
    }
    return composer.attach({ setText, setPending, showReply, onAsked });
  }, [composer, inConversation, setNotice, onAsked]);

  function compare(words: string) {
    const { turn, inChat } = conversation.compare(words);
    setText("");
    setNotice(inChat ? null : { kind: "comparison", turn });
  }

  async function ask() {
    setNotice(null);
    const intent = comparisonIntent(text, conversation.viewedCars, listingId);
    if (intent === "compare") {
      compare(text.trim());
      return;
    }
    if (intent === "clarify") {
      setNotice({ kind: "unclear" });
      return;
    }
    if (user === null) {
      setNotice({ kind: "sign_in", text });
      return;
    }
    const problemKey = textProblem(text, QUESTION_LIMITS);
    if (problemKey) {
      setNotice({ kind: "text", problemKey });
      return;
    }
    const turn: QuestionTurn = {
      kind: "question",
      id: newTurnId(),
      text: text.trim(),
      listingId,
      title,
      status: "pending",
      question: null,
      privateOutcome: null,
      problem: null,
    };
    conversation.addTurn(turn);
    setPending(true);
    // From here on the bar on screen may be a remounted one, or none: `composer.bar`.
    let delivered = false;
    try {
      const asked = await askQuestion(listingId, turn.text);
      const status = asked.status;
      if (asked.listing_id !== listingId) throw new Error("Unexpected listing");
      if (status === "auction") {
        conversation.updateTurn(turn.id, () => ({ ...turn, status: "private", auction: asked }));
        composer.bar?.showReply({ kind: "auction", answer: asked, text: turn.text });
      } else if (isPrivateOutcome(status)) {
        conversation.updateTurn(turn.id, () => ({ ...turn, status: "private", privateOutcome: status }));
        composer.bar?.showReply({ kind: "private", outcome: status });
      } else {
        conversation.updateTurn(turn.id, () => ({ ...turn, status: "answered", question: asked }));
        composer.bar?.onAsked(asked);
        composer.bar?.showReply({ kind: "answer", question: asked });
      }
      // `text` is the question as sent; a new one typed while waiting stays in the bar.
      delivered = asked.status !== "failed";
    } catch (error) {
      const problem = problemOf(error);
      const textError = textErrorOf(problem);
      conversation.updateTurn(turn.id, () => ({ ...turn, status: "refused", problem }));
      if (problem.code === "not_authenticated") composer.bar?.showReply({ kind: "sign_in", text: turn.text });
      else if (textError) composer.bar?.showReply({ kind: "text", problemKey: textError });
      else composer.bar?.showReply({ kind: "refused", problem });
    } finally {
      composer.settle(text, delivered);
    }
  }

  return (
    <ChatBar
      label={t("ask_label")}
      placeholder={t("ask_placeholder")}
      submitLabel={t("ask_submit")}
      maxLength={QUESTION_LIMITS.max}
      text={text}
      onTextChange={setText}
      onSubmit={ask}
      onCompare={compare}
      pending={pending}
      pendingMessage={t("asking")}
      notice={notice && <NoticeContent notice={notice} listingId={listingId} onGoogleSignIn={signedInWithGoogle} />}
      error={error}
      onCloseNotice={() => setNotice(null)}
    />
  );
}
