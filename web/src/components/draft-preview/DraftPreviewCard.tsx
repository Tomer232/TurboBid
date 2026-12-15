"use client";

import { Car, Clock3, ShieldCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { CardBadges } from "@/components/card/CardBadges";
import { useEnumLabel } from "@/components/listing/CarFacts";
import { BIDI_TAGS, Foreign, Ltr } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { useFormats } from "@/i18n/format";
import { cn } from "@/lib/utils";
import type { Highlight } from "./highlights";
import type { BadgeState, DraftPreview } from "./preview-card";

/** The owner's own copy of a draft photo; nobody else can read it (DF-2). */
export function draftFileUrl(draftId: string, fileId: string): string {
  return `/api/listing/sell/drafts/${encodeURIComponent(draftId)}/files/${encodeURIComponent(fileId)}`;
}

/** The title the published listing will carry, with the trim it keeps as a separate fact. */
function useCardTitle(card: DraftPreview): string {
  const locale = useLocale() as "he" | "en";
  const manual = card.manualTitle[locale];
  if (manual) return manual;
  const listingTitle = card.title?.[locale];
  if (!listingTitle) return [card.make?.[locale], card.model, card.trim, card.year].filter(Boolean).join(" ");
  if (!card.trim || listingTitle.includes(card.trim)) return listingTitle;
  // The automatic title ends in the year: the trim goes before it, as make/model/trim/year.
  const year = card.year ? ` ${card.year}` : "";
  return year && listingTitle.endsWith(year) ? `${listingTitle.slice(0, -year.length)} ${card.trim}${year}` : `${listingTitle} ${card.trim}`;
}

function Cover({ card, draftId }: { card: DraftPreview; draftId: string }) {
  const t = useTranslations("draft_card");
  const { cover } = card;
  return (
    <div className="relative aspect-4/3 w-full shrink-0 overflow-hidden rounded-sm bg-surface-2 sm:w-48">
      {cover ? (
        // A private photo behind the owner's session: the image optimizer cannot fetch it.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={draftFileUrl(draftId, cover.fileId)} alt={t("cover_alt")} className="size-full object-cover" />
      ) : (
        <p className="type-body-sm grid size-full place-items-center text-ink-muted">{t("no_photo")}</p>
      )}
      {cover && cover.state !== "ready" && (
        <p className="type-body-sm absolute inset-x-0 top-0 bg-surface-0/90 px-2 py-1">
          {t(cover.state === "reviewing" ? "photo_reviewing" : "photo_attention")}
        </p>
      )}
      {card.photoCount > 0 && (
        <span className="type-label absolute end-1.5 bottom-1.5 rounded-sm bg-ink px-1.5 text-surface-0" aria-label={t("photo_count", { count: card.photoCount })}>
          <Ltr>{`1/${card.photoCount}`}</Ltr>
        </span>
      )}
    </div>
  );
}

function MetadataRows({ card }: { card: DraftPreview }) {
  const t = useTranslations("draft_card");
  const formats = useFormats();
  const enumLabel = useEnumLabel();
  const first = [
    card.mileage && (
      <span key="km">
        {t.rich("km", { km: formats.number(card.mileage.km), ...BIDI_TAGS })}
        {card.mileage.source === "meter" && <span className="text-ink-muted"> ({t("km_from_meter")})</span>}
      </span>
    ),
    card.gearbox && <span key="gearbox">{enumLabel("gearbox", card.gearbox)}</span>,
  ].filter(Boolean);
  const second = [
    card.ownership?.count ? <span key="count">{t("owners", { count: card.ownership.count })}</span> : null,
    card.ownership?.type ? <span key="type">{enumLabel("owner_type", card.ownership.type)}</span> : null,
  ].filter(Boolean);
  return (
    <div className="type-body-sm flex flex-col">
      {[first, second].filter((row) => row.length > 0).map((row, index) => (
        <p key={index} className="flex flex-wrap gap-x-1.5">
          {row.flatMap((item, place) => (place ? [<span key={`dot-${place}`} aria-hidden="true">·</span>, item] : [item]))}
        </p>
      ))}
    </div>
  );
}

function WaitingBadge({ state }: { state: Exclude<BadgeState, { state: "result" }> }) {
  const t = useTranslations("draft_card.badge");
  const Icon = state.badge === "seller" ? ShieldCheck : Car;
  return (
    <li className="type-body-sm inline-flex items-center gap-1 rounded-sm bg-surface-2 px-2 py-0.5 text-ink-muted" data-badge-state={state.state}>
      {state.state === "pending" ? <Clock3 size={14} aria-hidden="true" /> : <Icon size={14} aria-hidden="true" />}
      {t(`${state.state}.${state.badge}`)}
    </li>
  );
}

function Badges({ badges }: { badges: BadgeState[] }) {
  const t = useTranslations("draft_card");
  const results = badges.flatMap((badge) => (badge.state === "result" ? [badge.summary] : []));
  const waiting = badges.filter((badge): badge is Exclude<BadgeState, { state: "result" }> => badge.state !== "result");
  return (
    <div aria-label={t("badges_label")} className="flex flex-wrap items-center gap-2">
      {results.length > 0 && <CardBadges badges={results} />}
      {waiting.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {waiting.map((badge) => <WaitingBadge key={badge.badge} state={badge} />)}
        </ul>
      )}
    </div>
  );
}

function FeatureText({ highlight }: { highlight: Highlight }) {
  const t = useTranslations();
  switch (highlight.kind) {
    case "horsepower":
      return <>{t.rich("draft_card.feature.horsepower", { horsepower: highlight.horsepower, ...BIDI_TAGS })}</>;
    case "airbags":
      return <>{t.rich("draft_card.feature.airbags", { count: highlight.airbags, ...BIDI_TAGS })}</>;
    case "system":
      return <>{t(`fact_names.safety.${highlight.code}` as "fact_names.safety.abs")}</>;
    default:
      return <>{t(`draft_card.feature.${highlight.kind}`)}</>;
  }
}

function Features({ highlights }: { highlights: Highlight[] }) {
  const t = useTranslations("draft_card");
  if (highlights.length === 0) return null;
  return (
    <ul aria-label={t("features_label")} title={t("features_label")} className="flex flex-wrap gap-1.5">
      {highlights.map((highlight) => (
        <li key={highlight.kind === "system" ? highlight.code : highlight.kind} className="type-body-sm rounded-full border border-line px-2.5 py-0.5">
          <FeatureText highlight={highlight} />
        </li>
      ))}
    </ul>
  );
}

interface DraftPreviewCardProps {
  card: DraftPreview;
  draftId: string;
  /** The Publish button, its state line, or nothing once published. */
  footer: ReactNode;
}

/** 065E, Claude Design seller card: one compact card that fills in as the conversation learns
 * each part. A photo with its count beside the title, two rows of facts, the opening price, the
 * checks, up to five model features, then the auction length and Publish in its footer. */
export function DraftPreviewCard({ card, draftId, footer }: DraftPreviewCardProps) {
  const t = useTranslations("draft_card");
  const formats = useFormats();
  const sell = useTranslations("sell");
  const headingId = useId();
  const title = useCardTitle(card);
  return (
    <article aria-labelledby={headingId} className="flex w-full max-w-140 flex-col gap-3 rounded-md border border-agent bg-surface-0 p-3">
      <div className="flex flex-col gap-3 sm:flex-row">
        <Cover card={card} draftId={draftId} />
        <div className="flex min-w-0 flex-col gap-2">
          <h3 id={headingId} className="type-card-title wrap-break-word">
            <Foreign>{title}</Foreign>
          </h3>
          <MetadataRows card={card} />
          {card.startingPrice !== null && (
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="type-body-sm text-ink-muted">{t("starting_price")}</span>
              <span className="type-price">
                <Ltr>{formats.price(card.startingPrice)}</Ltr>
              </span>
            </p>
          )}
          {card.reservePrice !== null && (
            <p className="type-body-sm text-ink-muted">{t.rich("reserve", { amount: formats.price(card.reservePrice), ...BIDI_TAGS })}</p>
          )}
          <Badges badges={card.badges} />
        </div>
      </div>
      <Features highlights={card.highlights} />
      <div className={cn("flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3")}>
        {card.duration && (
          <p className="flex items-baseline gap-2">
            <span className="type-body-sm text-ink-muted">{t("duration")}</span>
            <span className="font-semibold">{sell(`durations.${card.duration}`)}</span>
          </p>
        )}
        <div className="ms-auto">{footer}</div>
      </div>
    </article>
  );
}

export function PublishButton({ disabled, onPublish }: { disabled: boolean; onPublish: () => void }) {
  const t = useTranslations("draft_card");
  return (
    <Button type="button" variant="agent" disabled={disabled} onClick={onPublish}>
      {t("publish")}
    </Button>
  );
}
