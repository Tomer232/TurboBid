import { useLocale, useTranslations } from "next-intl";
import type { AuctionAnswer } from "@/lib/api/types";

/** Both chat surfaces show the original server snapshot, even after another bid. */
export function AuctionReply({ answer }: { answer: AuctionAnswer }) {
  const t = useTranslations("auctionAnswer");
  const locale = useLocale() === "he" ? "he-IL" : "en-GB";
  const dates = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Jerusalem",
    dateStyle: "short",
    timeStyle: "medium",
  });
  const time = (instant: string | null) => instant ? dates.format(new Date(instant)) : t("missing");
  const money = (amount: number) => <bdi dir="ltr">₪{amount.toLocaleString(locale)}</bdi>;

  return (
    <div data-testid="auction-answer" className="flex flex-col gap-1 wrap-anywhere">
      <p className="type-body-sm text-ink-muted">{t("source", { time: time(answer.as_of) })}</p>
      <p>
        {answer.current_price === null ? t("none") : <strong>{t("current")} {money(answer.current_price)}</strong>}
        {" · "}{t("opening")} {money(answer.starting_price)}
      </p>
      {answer.last_bid_amount !== null && (
        <p>{t("latest")} {money(answer.last_bid_amount)} · <bdi>{time(answer.last_bid_at)}</bdi></p>
      )}
      <p>{t("count")} {answer.bid_count} · {t("minimum")} {money(answer.minimum_bid)}</p>
      <p>{t("start")} <bdi>{time(answer.started_at)}</bdi> · {t("end")} <bdi>{time(answer.ends_at)}</bdi></p>
      {answer.mixed && <p>{t("followup")}</p>}
    </div>
  );
}
