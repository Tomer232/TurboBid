import { useTranslations } from "next-intl";
import { NotFoundCar } from "@/components/errors/NotFoundCar";
import { Link } from "@/i18n/navigation";

/** The Paper 404 board: the text and the way back at the inline start, the drawing beside it,
 * wrapping below it on narrow screens. */
export default function NotFound() {
  const t = useTranslations("not_found");
  return (
    <div className="flex flex-wrap items-center justify-between gap-12 px-4 py-16">
      <div className="flex min-w-0 flex-[1_1_460px] flex-col items-start gap-6">
        <p className="type-label flex items-center gap-2.5 uppercase" aria-hidden="true">
          <span className="rule-dash" />
          404
        </p>
        <h1 className="type-display text-[clamp(56px,8vw,115px)] leading-[0.86]">{t("title")}</h1>
        <p className="max-w-[460px] text-[19px] leading-[1.4] text-ink-soft">{t("body")}</p>
        <Link
          href="/"
          className="inline-flex min-h-12 items-center rounded-sm bg-ink px-5 font-semibold text-surface-0 no-underline hover:bg-ink-soft hover:text-surface-0"
        >
          {t("back")}
        </Link>
      </div>
      <NotFoundCar />
    </div>
  );
}
