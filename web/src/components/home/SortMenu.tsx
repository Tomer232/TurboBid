"use client";

import { ArrowDownUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useDisclosure } from "@/components/disclosure/useDisclosure";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { TOOL_BUTTON, TOOL_PANEL } from "./tool-panel";

const SORTS = ["rank", "ending"] as const;

const SORT_LINK =
  "block rounded-sm p-2 text-ink-muted no-underline hover:bg-surface-2 hover:text-ink aria-[current=true]:bg-surface-3 aria-[current=true]:text-ink aria-[current=true]:font-semibold";

/** HM-8: the Sort button and its two orders, best documented (the default) and ending
 * soonest. The choice lives in the URL with the filters. */
export function SortMenu({ query: queryString }: { query: string }) {
  const t = useTranslations("browse.filters");
  const { open, close, toggle, containerRef, buttonRef } = useDisclosure();
  const query = new URLSearchParams(queryString);
  const current = query.get("sort") ?? "rank";

  return (
    <div ref={containerRef} className="relative">
      <Button
        ref={buttonRef}
        type="button"
        variant="secondary"
        className={TOOL_BUTTON}
        aria-expanded={open}
        aria-controls="sort-menu"
        onClick={toggle}
      >
        <ArrowDownUp size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("sort")}
      </Button>
      <ul id="sort-menu" className={cn(TOOL_PANEL, "min-w-50 p-2")} hidden={!open}>
        {SORTS.map((sort) => (
          <li key={sort}>
            <Link
              href={{ pathname: "/", query: { ...Object.fromEntries(query), sort } }}
              scroll={false}
              aria-current={sort === current ? "true" : undefined}
              className={SORT_LINK}
              onClick={close}
            >
              {t(`sort_${sort}`)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
