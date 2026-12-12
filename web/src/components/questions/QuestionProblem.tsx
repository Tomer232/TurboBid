import { useTranslations } from "next-intl";
import { ProblemText } from "@/components/errors/ProblemMessage";
import { Alert } from "@/components/ui/alert";
import type { Problem } from "@/lib/api/types";
import { minutesToWait } from "@/lib/time-left";

/** A refused question or reply as a sentence. A `429` that says how long to wait says it in
 * minutes (AC-33). */
export function QuestionProblem({ problem }: { problem: Problem }) {
  return (
    <Alert variant="destructive" className="type-body-sm block">
      <QuestionProblemText problem={problem} />
    </Alert>
  );
}

export function QuestionProblemText({ problem }: { problem: Problem }) {
  const t = useTranslations("questions");
  if (problem.code === "rate_limited" && problem.retry_after !== undefined) {
    return t("rate_limited_wait", { minutes: minutesToWait(problem.retry_after) });
  }
  return <ProblemText problem={problem} />;
}
