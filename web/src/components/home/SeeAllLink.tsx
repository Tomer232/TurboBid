"use client";

import { useTranslations } from "next-intl";
import type { MouseEvent } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { LIST_ID } from "./list-id";

interface SeeAllLinkProps {
  /** The list's current query, which keeps its filters. */
  query: string;
  sort: "rank" | "ending";
  rowTitle: string;
}

/** HM-6: sets the list's sort and moves the visitor, and focus, to the list. Without scripts
 * it is a plain link to the same place. */
export function SeeAllLink({ query, sort, rowTitle }: SeeAllLinkProps) {
  const t = useTranslations("browse");
  const router = useRouter();
  const href = { pathname: "/", query: { ...Object.fromEntries(new URLSearchParams(query)), sort } };

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    router.push(href, { scroll: false });
    const list = document.getElementById(LIST_ID);
    list?.scrollIntoView();
    list?.focus({ preventScroll: true });
  }

  return (
    <Link href={{ ...href, hash: LIST_ID }} onClick={onClick} className="touch-target relative text-ink-muted">
      {t("see_all")}
      <span className="sr-only">: {rowTitle}</span>
    </Link>
  );
}
