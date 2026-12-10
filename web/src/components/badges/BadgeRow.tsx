import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { BadgeOut } from "@/lib/api/types";
import { BadgeColourPill } from "./BadgeColourPill";
import { BadgeReasons } from "./BadgeReasons";
import { NoticeMark } from "./NoticeMark";
import type { FactSource } from "./ReasonSources";
import { useReasonText } from "./reason-text";

// The name, the colour, the first reason and the chevron in one line; under 600px the reason
// takes a second line of its own.
const SUMMARY =
  "group grid w-full cursor-pointer grid-cols-[auto_auto_1fr_auto] items-center gap-x-4 gap-y-2 border-0 bg-transparent p-4 text-start max-sm:grid-cols-[1fr_auto_auto]";

interface BadgeRowProps {
  badge: BadgeOut;
  factSources: Map<string, FactSource>;
}

/** C-9.a, C-12.a, D-12.a: the badge, its colour and its first reason in one line; open, every
 * reason with its sources, then the coverage and what is missing. */
export function BadgeRow({ badge, factSources }: BadgeRowProps) {
  const t = useTranslations("badges");
  const reasonText = useReasonText("seller");
  const firstReason = badge.reasons.find((reason) => reason.level === "colour");
  const hasNotice = badge.reasons.some((reason) => reason.level === "notice");

  return (
    <Collapsible asChild data-badge={badge.badge}>
      {/* The trigger's focus ring runs over the card's edge, so the card does not clip it. */}
      <Card className="gap-0 overflow-visible py-0">
        <CollapsibleTrigger className={SUMMARY}>
          <span className="font-semibold">{t(badge.badge)}</span>
          <span className="flex items-center gap-1">
            <BadgeColourPill colour={badge.colour} />
            {hasNotice && <NoticeMark labelled />}
          </span>
          <span className="min-w-0 truncate max-sm:col-span-full max-sm:row-start-2 max-sm:whitespace-normal">
            {firstReason && reasonText(firstReason)}
          </span>
          <ChevronDown
            className="transition-transform duration-150 group-aria-expanded:rotate-180"
            size={20}
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </CollapsibleTrigger>
        {/* Closed, the reasons stay in the page, only hidden. */}
        <CollapsibleContent forceMount>
          <BadgeReasons badge={badge} factSources={factSources} view="seller" className="px-4 pb-4" />
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
