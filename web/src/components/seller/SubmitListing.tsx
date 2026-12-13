"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useHoldNewListings } from "@/components/announcements/AnnouncementsProvider";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { Button } from "@/components/ui/button";
import { submitListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";

interface SubmitListingProps {
  listingId: string;
  /** Submitted before and failed: the button says "submit again". */
  again: boolean;
  /** L-11: at least one photo must be on the listing; checked here before sending too. */
  hasPhoto: boolean;
  uploading: boolean;
  onSubmitted: () => Promise<void>;
}

/** W-3, AC-23: sends the listing for its checks. */
export function SubmitListing({ listingId, again, hasPhoto, uploading, onSubmitted }: SubmitListingProps) {
  const t = useTranslations("seller");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // NEW-2: no banner moves the page while the seller waits for the submission's answer.
  useHoldNewListings(pending);

  async function onSubmit() {
    setPending(true);
    setProblem(null);
    try {
      await submitListing(listingId);
      await onSubmitted();
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {!hasPhoto && <p className="type-body-sm text-ink-muted">{t("photo_needed")}</p>}
      {problem && <ProblemMessage problem={problem} />}
      <div>
        <Button type="button" disabled={pending || uploading || !hasPhoto} onClick={onSubmit}>
          {pending ? t("submitting") : again ? t("submit_again") : t("submit")}
        </Button>
      </div>
    </div>
  );
}
