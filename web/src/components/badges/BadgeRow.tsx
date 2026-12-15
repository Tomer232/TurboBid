"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { BadgeName, BadgeOut, ListingFactOut, ReasonOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { hasDisclosureLevel, isSimulated, useBadgeHeadlines } from "./badge-headline";
import { BadgeReasons } from "./BadgeReasons";
import { CarMark } from "./CarMark";
import { NoticeMark } from "./NoticeMark";
import { indexFactSources, type EvidenceDocument } from "./ReasonSources";
import { ShieldMark } from "./ShieldMark";
import type { BadgeView } from "./reason-text";

// A 44px target at every width; the words may take a second line rather than shrink or be
// cut, so a material finding is never truncated.
const CONTROL =
  "group inline-flex min-h-11 min-w-11 max-w-full cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1 text-start hover:bg-surface-2";

function panelId(badge: BadgeName): string {
  return `badge-panel-${badge}`;
}

interface ControlProps {
  badge: BadgeName;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/** A native button that opens its badge's details below the row (aria-expanded). */
function BadgeControl({ badge, expanded, onToggle, children }: ControlProps) {
  return (
    <button
      type="button"
      id={`badge-control-${badge}`}
      className={CONTROL}
      aria-expanded={expanded}
      aria-controls={panelId(badge)}
      onClick={onToggle}
      data-badge={badge}
    >
      {children}
      <ChevronDown
        className="flex-none text-ink-muted transition-transform duration-150 group-aria-expanded:rotate-180 motion-reduce:transition-none"
        size={16}
        strokeWidth={1.75}
        aria-hidden="true"
      />
    </button>
  );
}

function SellerFace({ badge }: { badge: BadgeOut }) {
  const t = useTranslations("badges");
  const formats = useFormats();
  const headlines = useBadgeHeadlines();
  const groups = badge.completed_groups;
  return (
    <>
      <ShieldMark level={badge.seller_level} groups={groups} colour={badge.colour} size="row" />
      <span className={cn("font-semibold wrap-break-word", badge.colour === "red" && "text-flag")} aria-hidden="true">
        {headlines.seller(badge, "full")}
      </span>
      <span className="sr-only">
        {headlines.sellerSpoken(badge)}.{" "}
        {groups &&
          (groups.length > 0
            ? t(isSimulated(badge) ? "disclosure.groups_simulated" : "disclosure.groups_done", {
                groups: formats.list(headlines.groups(groups)),
              })
            : t("disclosure.groups_none"))}
      </span>
    </>
  );
}

/** 065R: the notices' own short names when this version knows them, else that there is a
 * notice; the reasons in the badge's details below explain each one in full. */
function useNoticeExplanation(reasons: ReasonOut[]): string {
  const t = useTranslations("badges");
  const formats = useFormats();
  const names = reasons
    .filter((reason) => reason.level === "notice" && t.has(`findings.${reason.rule_id}`))
    .map((reason) => t(`findings.${reason.rule_id}`));
  return names.length > 0 ? t("notice_named", { notices: formats.list(names) }) : t("notice_spoken");
}

function CarFace({ badge }: { badge: BadgeOut }) {
  const t = useTranslations("badges");
  const headlines = useBadgeHeadlines();
  const hasNotice = badge.reasons.some((reason) => reason.level === "notice");
  const noticeExplanation = useNoticeExplanation(badge.reasons);
  return (
    <>
      <CarMark colour={badge.colour} size={24} />
      <span className="flex min-w-0 flex-col">
        <span className="sr-only">{t("car")}: </span>
        <span className="font-semibold wrap-break-word">{headlines.car(badge, badge.reasons, "full")}</span>
      </span>
      {hasNotice && (
        <span className="inline-flex items-center" data-notice title={noticeExplanation}>
          <NoticeMark />
          <span className="sr-only">{noticeExplanation}</span>
        </span>
      )}
    </>
  );
}

/** CP-4: a badge the listing has not been checked for yet: nothing to open. */
function PendingBadge({ badge }: { badge: BadgeName }) {
  const t = useTranslations("badges");
  return (
    <span className="inline-flex min-h-11 items-center gap-2 px-1.5 text-ink-muted" data-badge={badge} data-pending>
      {badge === "seller" ? (
        <ShieldMark level={undefined} groups={undefined} colour="grey" size="row" />
      ) : (
        <CarMark colour="grey" size={24} />
      )}
      <span>{t(badge === "seller" ? "disclosure.pending" : "car_pending")}</span>
    </span>
  );
}

interface BadgeRowProps {
  badges: BadgeOut[];
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
  /** The seller previews exactly what buyers see, with their own licence details. */
  view: BadgeView;
}

/** W-1 to W-4, W-9, 051e: the Seller shield and the Car finding side by side on one quiet
 * line. Each opens its details in the page flow below; both can be open at once. */
export function BadgeRow({ badges, documents, facts, view }: BadgeRowProps) {
  const t = useTranslations("badges");
  const [open, setOpen] = useState<ReadonlySet<BadgeName>>(new Set());
  const factSources = indexFactSources(documents, facts);
  const seller = badges.find((badge) => badge.badge === "seller");
  const car = badges.find((badge) => badge.badge === "car");
  // C-14: the due-diligence notice stays in view under the row once anything is checked.
  const checked = seller ?? car;

  function toggle(name: BadgeName): void {
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="checks-heading" data-badge-row>
      <h2 id="checks-heading" className="sr-only">
        {t("heading")}
      </h2>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {seller ? (
          <BadgeControl badge="seller" expanded={open.has("seller")} onToggle={() => toggle("seller")}>
            <SellerFace badge={seller} />
          </BadgeControl>
        ) : (
          <PendingBadge badge="seller" />
        )}
        <span aria-hidden="true" className="h-6 w-px bg-line" />
        {car ? (
          <BadgeControl badge="car" expanded={open.has("car")} onToggle={() => toggle("car")}>
            <CarFace badge={car} />
          </BadgeControl>
        ) : (
          <PendingBadge badge="car" />
        )}
      </div>
      {checked && (
        <p className="type-body-sm text-ink-muted">
          {hasDisclosureLevel(checked) ? `${t("detail.inspection")} ${t("detail.not_checked")}` : t("not_checked")}
        </p>
      )}
      {[seller, car].map(
        (badge) =>
          badge && (
            <Card
              key={badge.badge}
              id={panelId(badge.badge)}
              role="region"
              aria-labelledby={`badge-control-${badge.badge}`}
              className="gap-0 py-0"
              hidden={!open.has(badge.badge)}
            >
              <BadgeReasons badge={badge} factSources={factSources} view={view} className="p-4" />
            </Card>
          ),
      )}
    </section>
  );
}
