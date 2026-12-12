import { useTranslations } from "next-intl";
import { useFormats } from "@/i18n/format";
import type { AuctionAnswer } from "@/lib/api/types";
import { InQuestionLanguage } from "./QuestionLanguage";

/** QA-5, Q-14: use the submitted text even when the page locale or draft changes. */
export function AuctionReply({ answer, text }: { answer: AuctionAnswer; text: string }) {
  return (
    <InQuestionLanguage language={/[א-ת]/.test(text) ? "he" : "en"}>
      <Snapshot answer={answer} />
    </InQuestionLanguage>
  );
}

function Snapshot({ answer }: { answer: AuctionAnswer }) {
  const t = useTranslations("auctionAnswer");
  const format = useFormats();
  const time = (instant: string | null) => instant ? format.timestamp(instant) : t("missing");
  const money = (amount: number) => <bdi dir="ltr">{format.price(amount)}</bdi>;

  return (
    <div data-testid="auction-answer" className="flex flex-col gap-1 wrap-anywhere">
      <p className="type-body-sm text-ink-muted">{t("source", { time: "\u2066" + time(answer.as_of) + "\u2069" })}</p>
      <p>
        {answer.current_price === null ? t("none") : <strong>{t("current")} {money(answer.current_price)}</strong>}
        {" · "}{t("opening")} {money(answer.starting_price)}
      </p>
      {answer.last_bid_amount !== null && (
        <p>{t("latest")} {money(answer.last_bid_amount)} · <bdi dir="ltr">{time(answer.last_bid_at)}</bdi></p>
      )}
      <p>{t("count")} <bdi dir="ltr">{format.number(answer.bid_count)}</bdi> · {t("minimum")} {money(answer.minimum_bid)}</p>
      <p>{t("start")} <bdi dir="ltr">{time(answer.started_at)}</bdi> · {t("end")} <bdi dir="ltr">{time(answer.ends_at)}</bdi></p>
      {answer.mixed && <p>{t("followup")}</p>}
    </div>
  );
}
