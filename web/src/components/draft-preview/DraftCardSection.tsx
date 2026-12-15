"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TurboBidLine } from "@/components/sell-chat/ChatLines";
import type { SellerIntakeConversation } from "@/components/sell-intake/useSellerIntake";
import { STANDALONE_LINK } from "@/components/seller/standalone-link";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { getSellerListing } from "@/lib/api/listing-browser";
import type { BadgeColourOut } from "@/lib/api/types";
import { DraftPreviewCard, PublishButton } from "./DraftPreviewCard";
import { draftPreview, type PublishBlocker } from "./preview-card";
import type { PublicationState } from "./publication";

/** The listing's badges once the checks have judged it; before that the card shows neutral ones. */
function usePublishedBadges(state: PublicationState): BadgeColourOut[] {
  const [result, setResult] = useState<{ id: string; badges: BadgeColourOut[] } | null>(null);
  const liveListing = state.kind === "live" ? state.listingId : null;
  useEffect(() => {
    if (!liveListing) return;
    const controller = new AbortController();
    getSellerListing(liveListing, controller.signal).then(
      (listing) => setResult({
        id: liveListing,
        badges: listing.badges.map(({ badge, colour, reasons }) => ({
          badge, colour, has_notice: reasons.some((reason) => reason.level === "notice"),
        })),
      }),
      () => {},
    );
    return () => controller.abort();
  }, [liveListing]);
  return result?.id === liveListing ? result.badges : [];
}

function PublicationFooter({ state, blocked, onPublish }: { state: PublicationState; blocked: boolean; onPublish: () => void }) {
  const t = useTranslations("draft_card");
  if (state.kind === "draft") return <Link href={`/sell/${state.listingId}`}>{t("open_listing")}</Link>;
  if (state.kind === "live" || state.kind === "closed" || (state.kind === "checking" && state.slow)) {
    return <Link href={`/listings/${state.listingId}`} className={STANDALONE_LINK}>{t("open_listing")}</Link>;
  }
  if (state.kind === "check_failed") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/sell/${state.listingId}`} className={STANDALONE_LINK}>{t("open_listing")}</Link>
        <Button type="button" variant="agent" disabled={blocked} onClick={onPublish}>{t("retry")}</Button>
      </div>
    );
  }
  if (state.kind === "failed") {
    return <Button type="button" variant="agent" disabled={blocked} onClick={onPublish}>{t("retry")}</Button>;
  }
  const working = state.kind === "converting" || state.kind === "submitting" || state.kind === "checking";
  return <PublishButton disabled={blocked || working} onPublish={onPublish} />;
}

function StatusLine({ state, blocker }: { state: PublicationState; blocker: PublishBlocker | undefined }) {
  const t = useTranslations("draft_card");
  switch (state.kind) {
    case "ready":
      return <p>{blocker ? t(`blocker.${blocker}`) : t("ready")}</p>;
    case "failed":
      return <ProblemMessage problem={state.problem} />;
    case "checking":
      return <p role="status">{t(state.slow ? "state.checking_slow" : "state.checking")}</p>;
    default:
      return <p role="status">{t(`state.${state.kind}`)}</p>;
  }
}

/** 065E: the one draft card in the seller conversation, from the first save. Publish is the seller's own press; nothing is published without it. The
 * conversation holds the publication, so a remount shows where it is and sends nothing. */
export function DraftCardSection({ intake }: { intake: SellerIntakeConversation }) {
  const { car, intakeId, draftRevision, publishing } = intake;
  const badges = usePublishedBadges(publishing);
  if (!car || !intakeId || intake.destination) return null;

  const card = draftPreview({
    car,
    terms: intake.terms,
    files: intake.files,
    title: intake.title,
    manualTitle: intake.manualTitle,
    mileageSource: intake.readingSource === "meter" ? "meter" : intake.terms.mileage == null ? null : "typed",
    emphasis: intake.emphasis,
    unsavedWork: intake.reading || intake.save !== "saved" || (draftRevision?.busy ?? false),
    // The queue knows when nothing is on its way or waiting, stored files of a resumed draft included.
    filesSettled: intake.uploads ? !intake.uploads.busy : intake.filesSettled,
    published: publishing.kind === "checking" || publishing.kind === "live" ? { status: publishing.kind, badges } : null,
  });
  return (
    <ol>
      <TurboBidLine>
        <StatusLine state={publishing} blocker={card.blockers[0]} />
        <DraftPreviewCard
          card={card}
          draftId={intakeId}
          footer={<PublicationFooter state={publishing} blocked={card.blockers.length > 0 || !draftRevision} onPublish={intake.publish} />}
        />
      </TurboBidLine>
    </ol>
  );
}
