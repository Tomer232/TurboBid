import { useTranslations } from "next-intl";
import { ProblemText } from "@/components/errors/ProblemMessage";
import type { Problem } from "@/lib/api/types";
import { minutesToWait } from "@/lib/time-left";

interface FindProblemProps {
  problem: Problem;
  /** Whose words a wait is told in: finding cars, or the sell chat (spec 024 SW-11). */
  namespace?: "find" | "sell_chat";
}

/** FC-3: a refusal as a sentence. A `429` that says how long to wait says it in minutes. */
export function FindProblem({ problem, namespace = "find" }: FindProblemProps) {
  const t = useTranslations(namespace);
  if (problem.code === "rate_limited" && problem.retry_after !== undefined) {
    return t("rate_limited_wait", { minutes: minutesToWait(problem.retry_after) });
  }
  return <ProblemText problem={problem} />;
}
