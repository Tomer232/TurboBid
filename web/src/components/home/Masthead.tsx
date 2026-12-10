import { ArrowDown, MessageSquareText } from "lucide-react";
import { useTranslations } from "next-intl";
import { ConceptArtwork } from "@/components/brand/ConceptArtwork";
import { CHAT_INPUT_ID } from "@/components/chat/chat-ids";
import { LIST_ID } from "./list-id";

const ACTION = "inline-flex min-h-12 items-center gap-2 rounded-sm px-5 font-semibold whitespace-nowrap no-underline";

/** Photo Finish: the home page's opening spread. The headline and the two ways in on paper; the
 * vermilion model study beside it, labelled as concept artwork so it is never read as a car on
 * sale. The live cars, with their real photos, follow. */
export function Masthead() {
  const t = useTranslations("masthead");
  return (
    <section
      aria-labelledby="masthead-title"
      className="-mx-4 -mt-6 grid grid-cols-[0.82fr_1.18fr] md:-mx-[clamp(16px,4.3vw,56px)] border-b border-ink max-lg:grid-cols-1"
    >
      <div className="flex min-w-0 flex-col justify-between gap-8 px-[clamp(16px,4.3vw,56px)] py-[clamp(28px,4vw,58px)]">
        <p className="type-label flex items-center gap-2.5 uppercase">
          <span className="rule-dash" aria-hidden="true" />
          {t("overline")}
        </p>
        <h2 id="masthead-title" className="type-display text-[clamp(60px,6.6vw,112px)] leading-[0.84] wrap-anywhere">
          <span className="block">{t("title_first")}</span>
          <span className="year block text-[0.82em]">{t("title_second")}</span>
        </h2>
        <p className="max-w-[420px] text-[19px] leading-[1.4] text-ink-soft">{t("lead")}</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <a href={`#${CHAT_INPUT_ID}`} className={`${ACTION} bg-ink text-surface-0 hover:bg-ink-soft hover:text-surface-0`}>
            <MessageSquareText size={18} strokeWidth={1.75} aria-hidden="true" />
            {t("ask")}
          </a>
          <a href={`#${LIST_ID}`} className={`${ACTION} px-0 text-ink hover:text-brand`}>
            {t("browse")}
            <ArrowDown size={18} strokeWidth={1.75} aria-hidden="true" />
          </a>
        </div>
      </div>
      <ConceptArtwork preload className="min-h-[440px] max-lg:order-first max-lg:aspect-16/10 max-lg:min-h-0" />
    </section>
  );
}
