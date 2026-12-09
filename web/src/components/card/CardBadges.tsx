import { Check, Circle, Minus, X, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { COLOUR_TINT } from "@/components/badges/badge-colours";
import { inBadgeOrder } from "@/components/badges/badge-order";
import { NoticeMark } from "@/components/badges/NoticeMark";
import { Badge } from "@/components/ui/badge";
import type { BadgeColour, BadgeColourOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";

const ICONS: Record<BadgeColour, LucideIcon> = {
  green: Check,
  yellow: Minus,
  red: X,
  grey: Circle,
};

/** CD-3: the two badges as small pills, each with the colour's icon
 * and the badge name on the colour's tint (W-9). The colour is also said in words for screen
 * readers, so it is never carried by colour and shape alone. */
export function CardBadges({ badges }: { badges: BadgeColourOut[] }) {
  const t = useTranslations();
  if (badges.length === 0) {
    return <p className="type-body-sm text-ink-muted">{t("card.not_checked")}</p>;
  }
  return (
    <ul className="flex flex-wrap gap-1">
      {inBadgeOrder(badges).map(({ badge, colour, has_notice }) => {
        const Icon = ICONS[colour];
        return (
          // Smaller than a status pill: tighter, and in the badge's name as written.
          <Badge
            key={badge}
            asChild
            className={cn(COLOUR_TINT[colour], "px-1.5 py-px tracking-normal normal-case")}
            data-badge-mark={badge}
            data-colour={colour}
          >
            <li>
              <Icon size={12} strokeWidth={2.5} aria-hidden="true" data-icon={colour} />
              <span aria-hidden="true">{t(`badges.${badge}`)}</span>
              <span className="sr-only">
                {t("card.badge_colour", { badge: t(`badges.${badge}`), colour: t(`badge_colours.${colour}`) })}
              </span>
              {has_notice && <NoticeMark labelled />}
            </li>
          </Badge>
        );
      })}
    </ul>
  );
}
