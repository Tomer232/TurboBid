import { useTranslations } from "next-intl";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import problemStyles from "@/components/errors/ProblemMessage.module.css";
import type { Problem } from "@/lib/api/types";
import { minutesToWait } from "@/lib/time-left";

/** A refused question or reply as a sentence. A `429` that says how long to wait says it in
 * minutes (AC-33). */
export function QuestionProblem({ problem }: { problem: Problem }) {
  const t = useTranslations("questions");
  if (problem.code === "rate_limited" && problem.retry_after !== undefined) {
    return (
      <p role="alert" className={`${problemStyles.problem} type-body-sm`}>
        {t("rate_limited_wait", { minutes: minutesToWait(problem.retry_after) })}
      </p>
    );
  }
  return <ProblemMessage problem={problem} />;
}
