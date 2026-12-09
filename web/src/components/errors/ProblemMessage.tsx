import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Alert } from "@/components/ui/alert";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import type { Problem } from "@/lib/api/types";

/** Spec 024 SW-11: the two listing rules (L-18, L-19) point at the listings the seller has. */
const MY_LISTINGS_CODES = new Set(["listing_limit_reached", "car_already_yours"]);

/** UI-5: an API error as the catalogue's sentence for its code. A code the catalogue does
 * not know shows the generic sentence and the request id, so support can find it. */
export function ProblemMessage({ problem }: { problem: Problem }) {
  const t = useTranslations("errors");
  const formats = useFormats();
  const known = t.has(problem.code);
  let message: ReactNode = t("unknown");
  if (problem.code === "too_many_pages") {
    message = typeof problem.max_pages === "number"
      ? t.rich(problem.code, { max_pages: formats.number(problem.max_pages), ...BIDI_TAGS })
      : t("too_many_pages_unspecified");
  } else if (known) {
    message = t(problem.code);
  }
  return (
    <Alert variant="destructive" className="type-body-sm block">
      {message}
      {!known && problem.request_id && (
        <> {t.rich("reference", { id: problem.request_id, ...BIDI_TAGS })}</>
      )}
      {MY_LISTINGS_CODES.has(problem.code) && (
        <>
          {" "}
          <Link href="/me/listings">{t("my_listings_link")}</Link>
        </>
      )}
    </Alert>
  );
}
