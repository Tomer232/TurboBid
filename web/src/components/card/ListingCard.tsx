import { useTranslations } from "next-intl";
import Image from "next/image";
import { Card } from "@/components/ui/card";
import { DIRECTIONS, type Locale } from "@/i18n/routing";
import { photoSource } from "@/lib/api/listing-browser";
import type { ListingOut } from "@/lib/api/types";
import { CardBadges } from "./CardBadges";
import { CardName, FactsLine } from "./CarSummary";
import { PricePill } from "./PricePill";

// Cards run 4 across at most on a 1,200px page; 2 across on a tablet, 1 on a small phone.
const PHOTO_SIZES = "(max-width: 480px) 100vw, (max-width: 1000px) 50vw, 300px";

/** HM-16: why a search result matches, in the request's language. */
export interface MatchReason {
  text: string;
  language: Locale;
}

interface ListingCardProps {
  listing: ListingOut;
  /** CD-5: a search result, framed, with its "why" line at the bottom. */
  why?: MatchReason;
}

/** CD-1 to CD-5: one listing in a row, a list or the search results. The whole card is the
 * link to the car page. */
export function ListingCard({ listing, why }: ListingCardProps) {
  const t = useTranslations("card");
  const cover = listing.photos[0];

  const content = (
    <>
      <div className="relative grid aspect-4/3 place-items-center overflow-hidden rounded-[2px] bg-surface-3 text-ink-muted">
        {cover ? (
          <Image
            src={photoSource(cover.url)}
            alt=""
            fill
            sizes={PHOTO_SIZES}
            unoptimized
            className="object-cover transition-transform duration-500 group-hover:scale-[1.035] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
        ) : (
          <span className="type-body-sm">{t("no_photo")}</span>
        )}
        <PricePill listing={listing} />
      </div>
      <CardName listing={listing} />
      <FactsLine listing={listing} className="font-mono text-[12px] leading-4 text-ink-muted" />
      <CardBadges badges={listing.badges} />
    </>
  );

  // CD-4: in rows and lists a card has no frame.
  // Photo Finish: each card stands on an ink rule, like a column in a printed table.
  if (!why) return <article className="group relative flex min-w-0 flex-col gap-2 border-t border-ink pt-3">{content}</article>;
  // CD-5: a search result is framed, with its "why" line under a hairline.
  return (
    <article className="group relative flex min-w-0">
      <Card className="min-w-0 flex-1 gap-2 border-ink p-2.5">
        {content}
        <p
          lang={why.language}
          dir={DIRECTIONS[why.language]}
          className="type-body-sm mt-auto border-t border-line pt-2 text-ink-muted"
        >
          {why.text}
        </p>
      </Card>
    </article>
  );
}
