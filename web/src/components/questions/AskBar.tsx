"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ChatBar } from "@/components/chat/ChatBar";
import { useSession } from "@/components/session/SessionProvider";
import { Link } from "@/i18n/navigation";
import { askQuestion } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Problem, QuestionOut } from "@/lib/api/types";
import { QUESTION_LIMITS, textProblem } from "@/lib/question-text";
import { AnswerCard } from "./AnswerCard";
import { QuestionProblem } from "./QuestionProblem";

/** A question the public list never shows: it is answered to the asker only, in the card. */
type PrivateOutcome = "declined" | "failed";

/** What the thin card above the bar holds (CB-7, CP-13, CP-14). */
type Notice =
  | { kind: "text"; problemKey: string }
  | { kind: "sign_in" }
  | { kind: "refused"; problem: Problem }
  | { kind: "private"; outcome: PrivateOutcome }
  | { kind: "answer"; question: QuestionOut };

function isPrivateOutcome(status: QuestionOut["status"]): status is PrivateOutcome {
  return status === "declined" || status === "failed";
}

/** The `field_errors` key of a refusal about the text itself, if it is one. */
function textErrorOf(problem: Problem): string | undefined {
  return problem.errors?.find((fieldError) => fieldError.field === "text")?.message;
}

function NoticeContent({ notice, listingId }: { notice: Notice; listingId: string }) {
  const t = useTranslations("questions");
  const fieldErrors = useTranslations("field_errors");
  switch (notice.kind) {
    case "text":
      return <p role="alert">{fieldErrors(fieldErrors.has(notice.problemKey) ? notice.problemKey : "invalid")}</p>;
    case "sign_in":
      return (
        <p role="alert">
          <Link href={{ pathname: "/sign-in", query: { next: `/listings/${listingId}` } }}>{t("sign_in_to_ask")}</Link>
        </p>
      );
    case "refused":
      return <QuestionProblem problem={notice.problem} />;
    case "private":
      return (
        <p data-outcome={notice.outcome}>
          {t(notice.outcome)}
        </p>
      );
    case "answer":
      return <AnswerCard question={notice.question} />;
  }
}

interface AskBarProps {
  listingId: string;
  onAsked: (question: QuestionOut) => void;
}

/** CP-13, CP-14, Q-1.a: the car page's chat bar. It sends the question to the listing's
 * questions route and shows the answer in the thin card; a published answer also joins the
 * Q&A list. A signed-out visitor is asked to sign in first. The text stays in the bar after a
 * refusal and leaves it once the question is answered, unless a new one was typed meanwhile. */
export function AskBar({ listingId, onAsked }: AskBarProps) {
  const t = useTranslations("questions");
  const { user } = useSession();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function ask() {
    setNotice(null);
    if (user === null) {
      setNotice({ kind: "sign_in" });
      return;
    }
    const problemKey = textProblem(text, QUESTION_LIMITS);
    if (problemKey) {
      setNotice({ kind: "text", problemKey });
      return;
    }
    setPending(true);
    try {
      const asked = await askQuestion(listingId, text.trim());
      if (isPrivateOutcome(asked.status)) {
        setNotice({ kind: "private", outcome: asked.status });
      } else {
        onAsked(asked);
        setNotice({ kind: "answer", question: asked });
      }
      // `text` is the question as sent; a new one typed while waiting stays in the bar.
      if (asked.status !== "failed") setText((current) => (current === text ? "" : current));
    } catch (error) {
      const problem = problemOf(error);
      const textError = textErrorOf(problem);
      if (problem.code === "not_authenticated") setNotice({ kind: "sign_in" });
      else if (textError) setNotice({ kind: "text", problemKey: textError });
      else setNotice({ kind: "refused", problem });
    } finally {
      setPending(false);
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
      pending={pending}
      pendingMessage={t("asking")}
      notice={notice && <NoticeContent notice={notice} listingId={listingId} />}
      onCloseNotice={() => setNotice(null)}
    />
  );
}
