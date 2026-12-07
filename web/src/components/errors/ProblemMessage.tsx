import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Alert } from "@/components/ui/alert";
import type { Problem } from "@/lib/api/types";

/** UI-5: an API error as the catalogue's sentence for its code. A code the catalogue does
 * not know shows the generic sentence and the request id, so support can find it. */
export function ProblemMessage({ problem }: { problem: Problem }) {
  const t = useTranslations("errors");
  const known = t.has(problem.code);
  return (
    <Alert variant="destructive" className="type-body-sm block">
      {known ? t(problem.code) : t("unknown")}
      {!known && problem.request_id && (
        <> {t.rich("reference", { id: problem.request_id, ...BIDI_TAGS })}</>
      )}
    </Alert>
  );
}
