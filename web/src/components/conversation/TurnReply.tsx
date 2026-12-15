"use client";

import { useTranslations } from "next-intl";
import type { MouseEvent } from "react";
import { UnderstoodChips } from "@/components/find/FilterChips";
import { MatchSummary } from "@/components/find/MatchSummary";
import { AgentAnswer, SearchGuidance } from "@/components/find/SearchGuidance";
import { CarTurnReply } from "@/components/car-answers/CarTurnReply";
import { AuctionReply } from "@/components/questions/AuctionReply";
import { NotProvided } from "@/components/questions/NotProvided";
import { QuestionProblem } from "@/components/questions/QuestionProblem";
import { questionAnchor } from "@/components/questions/QuestionItem";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import type { ComparisonTurn, QuestionTurn, SearchAction, SearchTurn, Turn } from "@/lib/conversation";
import { ComparisonTable } from "./ComparisonTable";
import { useConversation } from "./ConversationProvider";

// The quiet inline links under a reply.
const REPLY_ACTIONS = "type-body-sm flex flex-wrap gap-x-4 gap-y-1";

function SearchReply({ turn, onRestore }: { turn: SearchTurn; onRestore: (turn: SearchAction) => void }) {
  const t = useTranslations();
  if (turn.status === "pending") return <p className="text-ink-muted">{t("find.finding")}</p>;
  if (turn.status === "failed") return <p>{t("conversation.search_failed")}</p>;
  // G-12: the lilac answer, with how many cars it found and what it understood; G-13: a
  // question back sits in the same block, with its choices.
  return (
    <div className="flex flex-col gap-1">
      <AgentAnswer>
        <SearchGuidance
          answer={turn}
          onChoose={(choice) => onRestore({ ...choice, previousMatch: turn.count && !turn.clarification ? turn.searchText : turn.previousMatch })}
        />
        {!turn.clarification && (turn.summary ? <MatchSummary summary={turn.summary} /> : (
          <p className="text-agent-ink">{turn.count === null ? t("conversation.updated") : t("conversation.found", { count: turn.count })}</p>
        ))}
        <UnderstoodChips filters={turn.filters} criteria={turn.criteria} family={turn.summary?.family} />
      </AgentAnswer>
      <p className={REPLY_ACTIONS}>
        <Button type="button" variant="quiet" size="inline" className="min-h-11" onClick={() => onRestore(turn)}>
          {t("conversation.show_results")}
        </Button>
      </p>
    </div>
  );
}

/** A click that follows the link in this tab; a modified or middle click opens it elsewhere. */
function followsInThisTab(event: MouseEvent): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** §6: the reply to a question about one car, with its links to that car, whatever page shows. */
function QuestionReply({ turn }: { turn: QuestionTurn }) {
  const t = useTranslations();
  const { showQuestionSource } = useConversation();
  const carPath = `/listings/${turn.listingId}`;
  if (turn.status === "pending") return <p className="text-ink-muted">{t("questions.asking")}</p>;
  if (turn.status === "refused" && turn.problem) return <QuestionProblem problem={turn.problem} />;
  if (turn.auction) return <AuctionReply answer={turn.auction} text={turn.text} />;
  // Q-4: a failed answer was neither answered nor sent to the seller, and reads as a failure.
  if (turn.status === "private" && turn.privateOutcome === "failed") {
    return <Alert variant="destructive" role={undefined} className="type-body-sm block">{t("questions.failed")}</Alert>;
  }
  if (turn.status === "private" && turn.privateOutcome) return <p>{t(`questions.${turn.privateOutcome}`)}</p>;
  const question = turn.question;
  if (!question) return null;
  const answer = question.sentences.map((sentence) => sentence.text).join(" ");
  return (
    <div className="flex flex-col gap-1">
      {question.status !== "not_provided" && (
        <p dir="auto" className="foreign wrap-anywhere">
          {answer}
        </p>
      )}
      {(question.status === "not_provided" || question.status === "partly_answered") && (
        <NotProvided language={question.language} answeredInPart={question.status === "partly_answered"} />
      )}
      <p className={REPLY_ACTIONS}>
        <Link
          href={`${carPath}#${questionAnchor(question.id)}`}
          onClick={(event) => {
            if (followsInThisTab(event)) showQuestionSource(turn.listingId, question.id, event.currentTarget.href);
          }}
        >
          {t("questions.see_in_list")}
        </Link>
      </p>
    </div>
  );
}

/** §7: the private comparison, in the conversation or, as a first message, in the thin card. */
export function ComparisonReply({ turn }: { turn: ComparisonTurn }) {
  const t = useTranslations("conversation");
  if (!turn.cars) return <p>{t("comparison_needs_two")}</p>;
  return <ComparisonTable cars={turn.cars} />;
}

interface TurnReplyProps {
  turn: Turn;
  onRestore: (turn: SearchAction) => void;
}

/** The concise reply under one buyer message. */
export function TurnReply({ turn, onRestore }: TurnReplyProps) {
  switch (turn.kind) {
    case "search":
      return <SearchReply turn={turn} onRestore={onRestore} />;
    case "question":
      return <QuestionReply turn={turn} />;
    case "comparison":
      return <ComparisonReply turn={turn} />;
    case "shown_car":
      return <CarTurnReply turn={turn} />;
  }
}
