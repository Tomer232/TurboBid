"use client";

import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useDisclosure } from "@/components/disclosure/useDisclosure";
import { TextField } from "@/components/form/TextField";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { countPanelFilters } from "@/lib/browse-query";
import { cn } from "@/lib/utils";
import { LIST_ID } from "./list-id";
import { TOOL_BUTTON, TOOL_PANEL } from "./tool-panel";

/** HM-8: the Filter button, showing how many filters are set, and its panel. The panel is a
 * plain GET form, so the filters live in the URL: a reload and the back button keep them. The
 * limits mirror the API's (NF-28). */
export function FilterPanel({ query: queryString }: { query: string }) {
  const t = useTranslations("browse.filters");
  const { open, toggle, containerRef, buttonRef } = useDisclosure();
  const query = new URLSearchParams(queryString);
  const value = (name: string) => query.get(name) ?? "";
  const count = countPanelFilters(query);
  const kept = ["status", "sort", "no_red", "min_seller_level"].filter((name) => query.has(name));
  const green = query.getAll("green");

  return (
    <div ref={containerRef} className="relative">
      <Button
        ref={buttonRef}
        type="button"
        variant="secondary"
        className={TOOL_BUTTON}
        aria-expanded={open}
        aria-controls="filter-panel"
        onClick={toggle}
      >
        <SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("button")}
        {count > 0 && (
          <>
            <span
              className="inline-grid h-5 min-w-5 place-items-center rounded-full bg-signal px-1.25 font-mono text-[11px] text-ink"
              aria-hidden="true"
            >
              {count}
            </span>
            <span className="sr-only">, {t("count", { count })}</span>
          </>
        )}
      </Button>
      <form
        id="filter-panel"
        method="get"
        action={`#${LIST_ID}`}
        className={cn(TOOL_PANEL, "grid w-[min(420px,100vw-2*var(--space-4))] grid-cols-2 gap-4 p-4")}
        hidden={!open}
      >
        {kept.map((name) => (
          <input key={name} type="hidden" name={name} value={value(name)} />
        ))}
        {green.map((badge) => <input key={badge} type="hidden" name="green" value={badge} />)}
        <TextField label={t("make")} name="make" defaultValue={value("make")} maxLength={100} />
        <TextField label={t("model")} name="model" defaultValue={value("model")} maxLength={100} />
        <TextField label={t("year_min")} name="year_min" type="number" min={1900} max={2100} defaultValue={value("year_min")} />
        <TextField label={t("year_max")} name="year_max" type="number" min={1900} max={2100} defaultValue={value("year_max")} />
        <TextField label={t("max_price")} name="max_price" type="number" min={1} defaultValue={value("max_price")} />
        <div className="col-span-full flex items-center gap-4">
          <Button type="submit" variant="secondary">
            {t("apply")}
          </Button>
          <Link
            href={{ pathname: "/", query: { ...Object.fromEntries(kept.map((name) => [name, value(name)])), green }, hash: LIST_ID }}
            className="text-ink-muted"
          >
            {t("clear")}
          </Link>
        </div>
      </form>
    </div>
  );
}
