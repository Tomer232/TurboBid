import { useTranslations } from "next-intl";
import type { BadgeColourOut } from "@/lib/api/types";
import { BadgeColourPill } from "./BadgeColourPill";
import { inBadgeOrder } from "./badge-order";
import { NoticeMark } from "./NoticeMark";

/** The seller dashboard's badge colours. */
export function BadgeColours({ badges }: { badges: BadgeColourOut[] }) {
  const t = useTranslations();
  if (badges.length === 0) {
    return <p className="type-body-sm text-ink-muted">{t("card.not_checked")}</p>;
  }
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-2">
      {inBadgeOrder(badges).map(({ badge, colour, has_notice }) => (
        <div key={badge} className="flex flex-col gap-1">
          <dt className="type-body-sm text-ink-muted">{t(`badges.${badge}`)}</dt>
          <dd className="flex items-center gap-1">
            <BadgeColourPill colour={colour} />
            {has_notice && <NoticeMark labelled />}
          </dd>
        </div>
      ))}
    </dl>
  );
}
