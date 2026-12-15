import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { FindSummary } from "@/lib/find-summary";

/** 065S S2, S3: the reply to a search, from the same numbers the results show. The total is
 * every eligible match, never just the cards on the first screen; the order and the lead price
 * are said only when the buyer asked for an order. */
export function MatchSummary({ summary }: { summary: FindSummary }) {
  const t = useTranslations("conversation");
  const tFind = useTranslations("find");
  const formats = useFormats();
  const { total, exact, visible, sort, family, leadPrice } = summary;
  const found = `found_${exact || total === 0 ? "exact" : "returned"}${family ? "_family" : ""}` as const;
  return (
    <p className="text-agent-ink">
      {t(found, { count: total })}
      {sort === "relevance" && total > visible && visible > 1 && <> {t("best_visible", { count: visible })}</>}
      {sort !== "relevance" && total > 1 && !summary.orderAnnounced && <> {t("sorted", { order: tFind(`order.${sort}`) })}</>}
      {leadPrice !== null && (sort === "price_asc" || sort === "price_desc") && (
        <> {t.rich(`lead_price.${sort}`, { price: formats.price(leadPrice), ...BIDI_TAGS })}</>
      )}
    </p>
  );
}
