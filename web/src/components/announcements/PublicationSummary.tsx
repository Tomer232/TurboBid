import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { photoSource } from "@/lib/api/listing-browser";
import { isMatchFactsV1, type ListingLiveEvent } from "@/lib/live/events";
import { titleInLocale } from "@/lib/localized-text";

const THUMB =
  "relative grid h-12 w-16 flex-none place-items-center overflow-hidden rounded-[2px] bg-surface-3 text-center text-ink-muted";

/** "Audi Q3 · 2024": the public title in the page's language, with the model year when the
 * title does not already carry it. */
export function publicationName(event: ListingLiveEvent, locale: string): string {
  const title = titleInLocale(event.title, locale);
  const year = isMatchFactsV1(event.match) ? event.match.year : null;
  return year === null || title.includes(String(year)) ? title : `${title} · ${year}`;
}

/** NEW-2: a new listing in brief: cover thumbnail, name and opening price. */
export function PublicationSummary({ event }: { event: ListingLiveEvent }) {
  const t = useTranslations("announcements");
  const locale = useLocale();
  const formats = useFormats();

  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className={THUMB}>
        {event.cover ? (
          <Image src={photoSource(event.cover.url)} alt="" fill sizes="64px" unoptimized className="object-cover" />
        ) : (
          <span className="type-label">{t("no_photo")}</span>
        )}
      </div>
      <div className="flex min-w-0 flex-col">
        <p className="type-body font-semibold wrap-anywhere">
          <bdi dir="auto" className="foreign">
            {publicationName(event, locale)}
          </bdi>
        </p>
        <p className="type-data text-ink-muted">
          {t("opening_price")} <Ltr>{formats.price(event.opening_price)}</Ltr>
        </p>
      </div>
    </div>
  );
}
