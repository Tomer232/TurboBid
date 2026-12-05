"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import formStyles from "@/components/form/form.module.css";
import { submitListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";
import styles from "./seller.module.css";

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
    <div className={styles.section}>
      {!hasPhoto && <p className={`${styles.muted} type-body-sm`}>{t("photo_needed")}</p>}
      {problem && <ProblemMessage problem={problem} />}
      <div>
        <button
          type="button"
          className={formStyles.primaryButton}
          disabled={pending || uploading || !hasPhoto}
          onClick={onSubmit}
        >
          {pending ? t("submitting") : again ? t("submit_again") : t("submit")}
        </button>
      </div>
    </div>
  );
}
