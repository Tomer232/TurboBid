"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import type { Problem } from "@/lib/api/types";

/** A refusal worth trying again: the service or the network failed, not the listing. */
export function isRetryable(problem: Problem): boolean {
  return problem.status === 0 || problem.status === 429 || problem.status >= 500;
}

/** The heading takes focus, since the page the visitor expected is not there. */
function useFocusedHeading() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return heading;
}

/** 061F U5.5, SR15: a missing listing and someone else's listing read the same, whatever its
 * status, so the page gives away neither its existence nor its owner. */
export function ListingUnavailable() {
  const t = useTranslations("not_found");
  const heading = useFocusedHeading();
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 ref={heading} tabIndex={-1} className="type-h1 outline-none">
        {t("title")}
      </h1>
      <p className="text-ink-soft">{t("body")}</p>
      <Button asChild size="lg" className="no-underline">
        <Link href="/">{t("back")}</Link>
      </Button>
    </div>
  );
}

/** 061F U5.5: the owner read failed in the service or the network; trying again may work. */
export function ListingLoadFailed({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("route_error");
  const heading = useFocusedHeading();
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 ref={heading} tabIndex={-1} className="type-h1 outline-none">
        {t("title")}
      </h1>
      <p role="alert" className="text-ink-soft">
        {t("body")}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="lg" onClick={onRetry}>
          {t("retry")}
        </Button>
        <Button asChild variant="outline" size="lg" className="no-underline">
          <Link href="/">{t("home")}</Link>
        </Button>
      </div>
    </div>
  );
}
