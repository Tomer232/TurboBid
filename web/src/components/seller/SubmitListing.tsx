"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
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
  /** 056J2: the photo review keeps the listing from being sent, with why when there is
   * something to say beside a refusal already shown. */
  galleryBlock?: { message: string | null } | null;
  /** 056J2: a 409 that names the photos holding the listing back. */
  onGalleryRefusal?: (problem: Problem) => void;
}

/** W-3, AC-23: sends the listing for its checks. */
export function SubmitListing({
  listingId,
  again,
  hasPhoto,
  uploading,
  onSubmitted,
  galleryBlock = null,
  onGalleryRefusal,
}: SubmitListingProps) {
  const t = useTranslations("seller");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function onSubmit() {
    setPending(true);
    setProblem(null);
    try {
      await submitListing(listingId);
      await onSubmitted();
    } catch (error) {
      const refusal = problemOf(error);
      setProblem(refusal);
      if (isGalleryRefusal(refusal)) onGalleryRefusal?.(refusal);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {!hasPhoto && <p className="type-body-sm text-ink-muted">{t("photo_needed")}</p>}
      {hasPhoto && galleryBlock?.message && <p className="type-body-sm text-ink-muted">{galleryBlock.message}</p>}
      {problem && <ProblemMessage problem={problem} />}
      <div>
        <Button type="button" disabled={pending || uploading || !hasPhoto || galleryBlock !== null} onClick={onSubmit}>
          {pending ? t("submitting") : again ? t("submit_again") : t("submit")}
        </Button>
      </div>
    </div>
  );
}
