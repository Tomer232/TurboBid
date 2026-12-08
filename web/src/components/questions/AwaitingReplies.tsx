"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { useMyItems } from "@/components/me/useMyItems";
import { Link } from "@/i18n/navigation";
import { getAwaitingReplies } from "@/lib/api/listing-browser";
import type { FactSource } from "@/components/badges/ReasonSources";
import type { QuestionOut } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import { QuestionItem } from "./QuestionItem";

// The listing's facts are not loaded here, so a partly answered question's fact citation shows
// its quote without naming where it comes from (spec 031 PA-5).
const NO_FACT_SOURCES = new Map<string, FactSource>();

/** Q-4.b, AC-35: the seller's questions waiting for a reply across their listings, oldest
 * first as the API lists them, each under its listing and with a reply box. A reply shows in
 * place of the box. */
export function AwaitingReplies() {
  const t = useTranslations("questions");
  const locale = useLocale();
  const loaded = useMyItems(getAwaitingReplies);
  const [replies, setReplies] = useState<Record<string, QuestionOut>>({});
  if (loaded === null) return null;

  function keepReply(replied: QuestionOut) {
    setReplies((current) => ({ ...current, [replied.id]: replied }));
  }

  return (
    <section className="flex max-w-reading flex-col gap-4" aria-labelledby="awaiting-heading">
      <h2 id="awaiting-heading" className="type-h2">
        {t("awaiting_heading")}
      </h2>
      {"problem" in loaded && <ProblemMessage problem={loaded.problem} />}
      {"items" in loaded && loaded.items.length === 0 && <p className="text-ink-muted">{t("awaiting_empty")}</p>}
      {"items" in loaded && loaded.items.length > 0 && (
        <ul className="flex flex-col gap-2">
          {loaded.items.map((item) => (
            <QuestionItem
              key={item.id}
              question={replies[item.id] ?? item}
              factSources={NO_FACT_SOURCES}
              canReply
              onReplied={keepReply}
              context={
                <Link href={`/listings/${item.listing_id}`} dir="auto" className="foreign font-semibold wrap-anywhere">
                  {inLocale(item.listing_title, locale)}
                </Link>
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}
