"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { useHoldNewListings } from "@/components/announcements/AnnouncementsProvider";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { Button } from "@/components/ui/button";
import { submitListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";
import { isGalleryRefusal } from "./gallery-review";

interface SubmitListingProps {
  listingId: string;
  /** Submitted before and failed: the button says "submit again". */
  again: boolean;
  /** L-11: at least one photo must be on the listing; checked here before sending too. */
  hasPhoto: boolean;
  uploading: boolean;
  onSubmitted: () => Promise<void>;
  /** J9: reads the listing's status again after a submit whose outcome is unknown. */
  recheckStatus: () => Promise<void>;
  /** 056J2: the photo review keeps the listing from being sent, with why when there is
   * something to say beside a refusal already shown. */
  galleryBlock?: { message: string | null } | null;
  /** 056J2: a 409 that names the photos holding the listing back. */
  onGalleryRefusal?: (problem: Problem) => void;
  /** 056J2: the last photo refusal still applies; once it is resolved its message goes. */
  galleryRefusalActive?: boolean;
}

/** J9: a lost or failed answer can follow a submit the server stored, and a status refusal can
 * answer a second send of one it already took. Only the listing's status can tell. */
function outcomeUncertain(problem: Problem): boolean {
  return problem.status === 0 || problem.status >= 500 || problem.code === "invalid_transition";
}

/** W-3, AC-23: sends the listing for its checks. */
export function SubmitListing({
  listingId,
  again,
  hasPhoto,
  uploading,
  onSubmitted,
  recheckStatus,
  galleryBlock = null,
  onGalleryRefusal,
  galleryRefusalActive = false,
}: SubmitListingProps) {
  const t = useTranslations("seller");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // Two clicks can land before React disables the button; only the first one sends.
  const sending = useRef(false);
  // NEW-2: no banner moves the page while the seller waits for the submission's answer.
  useHoldNewListings(pending);
  const shownProblem = problem && isGalleryRefusal(problem) && !galleryRefusalActive ? null : problem;

  async function onSubmit() {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setProblem(null);
    try {
      await submitListing(listingId);
      await onSubmitted();
    } catch (error) {
      const refusal = problemOf(error);
      // A stored submit moves the listing on and this button goes with it; a read that fails
      // or still finds the listing editable leaves the refusal and the retry to the seller.
      if (outcomeUncertain(refusal)) await recheckStatus();
      setProblem(refusal);
      if (isGalleryRefusal(refusal)) onGalleryRefusal?.(refusal);
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {!hasPhoto && <p className="type-body-sm text-ink-muted">{t("photo_needed")}</p>}
      {hasPhoto && galleryBlock?.message && <p className="type-body-sm text-ink-muted">{galleryBlock.message}</p>}
      {shownProblem && <ProblemMessage problem={shownProblem} />}
      <div>
        <Button type="button" disabled={pending || uploading || !hasPhoto || galleryBlock !== null} onClick={onSubmit}>
          {pending ? t("submitting") : again ? t("submit_again") : t("submit")}
        </Button>
      </div>
    </div>
  );
}
