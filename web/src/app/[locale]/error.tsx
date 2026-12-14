"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

interface RouteErrorProps {
  retry: () => void;
}

/** ER1: a page that fails to render keeps the site header and its language. It offers a
 * retry and a link home that works without browser history, as in a freshly opened tab.
 * The thrown value is never shown, since its message may hold internal details. */
export default function RouteError({ retry }: RouteErrorProps) {
  const t = useTranslations("route_error");
  const heading = useRef<HTMLHeadingElement>(null);

  // The control that led here may be gone, so keyboard and screen reader users start at the heading.
  useEffect(() => heading.current?.focus(), []);

  return (
    <div className="flex flex-col items-start gap-6 px-4 py-16">
      <h1 ref={heading} tabIndex={-1} className="type-display text-[clamp(40px,6vw,80px)] leading-[0.9] outline-none">
        {t("title")}
      </h1>
      <p className="max-w-[460px] text-[19px] leading-[1.4] text-ink-soft">{t("body")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={retry} className="min-h-12 px-5">
          {t("retry")}
        </Button>
        <Button asChild variant="outline" className="min-h-12 px-5 no-underline">
          <Link href="/">{t("home")}</Link>
        </Button>
      </div>
    </div>
  );
}
