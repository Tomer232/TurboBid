import { useTranslations } from "next-intl";
import { useBadgeHeadlines, useSpokenBadge } from "@/components/badges/badge-headline";
import { inBadgeOrder } from "@/components/badges/badge-order";
import { CarMark } from "@/components/badges/CarMark";
import { NoticeMark } from "@/components/badges/NoticeMark";
import { ShieldMark } from "@/components/badges/ShieldMark";
import type { BadgeColourOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";

/** CD-3, 051e: the small shield with the level and the Car symbol with its short finding,
 * beside the car's facts. Not interactive: the whole card stays one link to the car page. */
export function CardBadges({ badges }: { badges: BadgeColourOut[] }) {
  const t = useTranslations();
  const headlines = useBadgeHeadlines();
  const spoken = useSpokenBadge();
  if (badges.length === 0) {
    return <p className="type-body-sm text-ink-muted">{t("card.not_checked")}</p>;
  }
  return (
    <ul className="type-body-sm flex flex-wrap items-center gap-x-3 gap-y-1">
      {inBadgeOrder(badges).map((badge) => (
        <li
          key={badge.badge}
          className={cn("inline-flex min-w-0 items-center gap-1", badge.colour === "red" && "text-flag")}
          data-badge-mark={badge.badge}
          data-colour={badge.colour}
        >
          {badge.badge === "seller" ? (
            <ShieldMark level={badge.seller_level} groups={undefined} colour={badge.colour} size="card" />
          ) : (
            <CarMark colour={badge.colour} size={16} />
          )}
          <span aria-hidden="true" className="wrap-break-word">
            {badge.badge === "seller" ? headlines.seller(badge, "short") : headlines.car(badge, [], "short")}
          </span>
          <span className="sr-only">{spoken(badge)}</span>
          {badge.has_notice && <NoticeMark labelled />}
        </li>
      ))}
    </ul>
  );
}
