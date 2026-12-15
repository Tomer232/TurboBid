"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TurboBidLine } from "@/components/sell-chat/ChatLines";
import type { SellerIntakeConversation } from "@/components/sell-intake/useSellerIntake";
import { STANDALONE_LINK } from "@/components/seller/standalone-link";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { getSellerListing, writeListingText } from "@/lib/api/listing-browser";
import type { BadgeColourOut, CarCard } from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";
import { saveDraftDescription } from "./draft-copy";
import { DraftPreviewCard, PublishButton } from "./DraftPreviewCard";
import { ListingCopy } from "./listing-copy";
import { draftPreview, type PublishBlocker } from "./preview-card";
import { Publication, type PublicationState } from "./publication";

function automaticTitle(car: CarCard) {
  const title = (make: string | null) => [make, car.commercial_name ?? car.model_he, car.trim, car.year].filter(Boolean).join(" ");
  return { he: title(car.make_he), en: title(car.make_en ?? car.make_he) };
}

/** The listing's description, written once the car and its reading are known and saved to the
 * draft, so the published listing carries it. The card itself shows no paragraph. */
function useDraftDescription(intake: SellerIntakeConversation, car: CarCard | null) {
  const copy = useMemo(() => (car ? new ListingCopy(writeListingText, () => automaticTitle(car), () => {}) : null), [car]);
  const { plate, intakeId, draftRevision } = intake;
  const km = intake.terms.mileage;
  useEffect(() => {
    if (!copy || !plate || !intakeId || !draftRevision || km == null) return;
    void copy.request(plate, km).then((asked) => {
      const text = copy.current();
      if (asked && copy.result.kind === "written" && text) void saveDraftDescription(draftRevision, intakeId, text.description).catch(() => {});
    });
  }, [copy, plate, intakeId, draftRevision, km]);
}

/** The listing's badges once the checks have judged it; before that the card shows neutral ones. */
function usePublishedBadges(state: PublicationState): BadgeColourOut[] {
  const [badges, setBadges] = useState<BadgeColourOut[]>([]);
  const liveListing = state.kind === "live" ? state.listingId : null;
  useEffect(() => {
    if (!liveListing) return;
    const controller = new AbortController();
    getSellerListing(liveListing, controller.signal).then(
      (listing) => setBadges(listing.badges.map(({ badge, colour, reasons }) => ({ badge, colour, has_notice: reasons.some((reason) => reason.level === "notice") }))),
      () => {},
    );
    return () => controller.abort();
  }, [liveListing]);
  return badges;
}

function PublicationFooter({ state, blocked, onPublish }: { state: PublicationState; blocked: boolean; onPublish: () => void }) {
  const t = useTranslations("draft_card");
  if (state.kind === "live" || state.kind === "check_failed" || (state.kind === "checking" && state.slow)) {
    return <Link href={`/listings/${state.listingId}`} className={STANDALONE_LINK}>{t("open_listing")}</Link>;
  }
  if (state.kind === "failed") {
    return <Button type="button" variant="agent" onClick={onPublish}>{t("retry")}</Button>;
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

/** 065E: the one draft card in the seller conversation, once the draft is saved with a car, a
 * price and a photo. Publish is the seller's own press; nothing is published without it. */
export function DraftCardSection({ intake }: { intake: SellerIntakeConversation }) {
  const { car, intakeId, draftRevision } = intake;
  const [state, setState] = useState<PublicationState>({ kind: "ready", listingId: null });
  const publication = useMemo(() => (intakeId ? new Publication(intakeId, setState) : null), [intakeId]);
  const badges = usePublishedBadges(state);
  useDraftDescription(intake, car && !isPersonalImport(car) ? car : null);

  const hasPhoto = intake.files.some((file) => file.purpose === "gallery");
  if (!car || !intakeId || !publication || intake.terms.starting_price == null || !hasPhoto) return null;

  const card = draftPreview({
    car,
    terms: intake.terms,
    files: intake.files,
    mileageSource: intake.readingSource === "meter" ? "meter" : intake.terms.mileage == null ? null : "typed",
    emphasis: [],
    unsavedWork: intake.save === "saving" || (draftRevision?.busy ?? false),
    // The hook's `filesSettled` is the queue's callback; an idle queue is the settled state.
    filesSettled: !(intake.uploads?.busy ?? false),
    published: state.kind === "checking" || state.kind === "live" ? { status: state.kind, badges } : null,
  });
  const publish = () => {
    if (draftRevision) void publication.publish(draftRevision.currentRevision);
  };
  return (
    <ol>
      <TurboBidLine>
        <StatusLine state={state} blocker={card.blockers[0]} />
        <DraftPreviewCard
          card={card}
          draftId={intakeId}
          footer={<PublicationFooter state={state} blocked={card.blockers.length > 0 || !draftRevision} onPublish={publish} />}
        />
      </TurboBidLine>
    </ol>
  );
}
