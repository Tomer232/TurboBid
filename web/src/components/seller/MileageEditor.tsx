"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useUnsavedChanges } from "@/components/announcements/AnnouncementsProvider";
import { Ltr } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFormats } from "@/i18n/format";
import { correctMileage } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { MileageCorrection, MileageReview } from "@/lib/api/types";
import { DOCUMENT_RULES } from "@/lib/file-rules";
import { DocumentConsent } from "./DocumentConsent";
import { FileButton } from "./FileButton";
import { SellerSection } from "./SellerSection";

interface Props {
  listingId: string;
  mileage: number;
  review: MileageReview;
  reload: () => Promise<void>;
  onFiles: (files: File[]) => void;
  uploading: boolean;
}

export function MileageEditor({ listingId, mileage, review, reload, onFiles, uploading }: Props) {
  const t = useTranslations("seller.mileage_review");
  const formats = useFormats();
  const [value, setValue] = useState(String(mileage));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"floor" | "failed" | "stale" | null>(null);
  const disabled = busy || uploading;
  // NEW-2: a typed mileage that was not saved yet makes View ask before leaving.
  useUnsavedChanges(value !== String(mileage));

  async function save(choice: MileageCorrection) {
    setBusy(true);
    setError(null);
    try {
      await correctMileage(listingId, review.token, choice);
      await reload();
    } catch (reason) {
      const code = problemOf(reason).code;
      if (code === "stale_badge_action") {
        setError("stale");
        await reload();
      } else {
        setError(code === "mileage_below_registry" ? "floor" : "failed");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <SellerSection headingId="mileage-review" heading={t("heading")}>
      <p>{t("entered", { km: formats.number(mileage) })}</p>
      {review.photo_km !== null && <p>{t("reading", { km: formats.number(review.photo_km) })}</p>}
      {review.capture_date && <p>{t("taken")} <Ltr>{formats.date(review.capture_date)}</Ltr></p>}
      <p className="type-body-sm text-ink-muted">{t(review.status)}</p>
      {review.can_check_original && (
        <Button type="button" variant="secondary" disabled={disabled} onClick={() => save({ source: "check_original" })}>
          {t("check")}
        </Button>
      )}
      {review.photo_km !== null && review.photo_km !== mileage && (
        <Button type="button" disabled={disabled} onClick={() => save({ source: "photo" })}>
          {t("use", { km: formats.number(review.photo_km) })}
        </Button>
      )}
      {review.status !== "current" && review.status !== "ambiguous" && (
        <form className="flex flex-col gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) void save({ source: "manual", mileage: Number(value) });
        }}>
          <p className="type-body-sm">{t("manual")}</p>
          <label>
            {t("edit")}
            <Input dir="ltr" inputMode="numeric" pattern="[0-9]{1,6}" required disabled={disabled}
              value={value} onChange={(event) => setValue(event.target.value)} />
          </label>
          <Button type="submit" disabled={disabled}>{t("save")}</Button>
        </form>
      )}
      {busy && <p role="status">{t("saving")}</p>}
      {error && <p role="alert" className="text-flag">{t(error)}</p>}
      <p className="type-body-sm text-ink-muted">{t("original_hint")}</p>
      <FileButton rules={DOCUMENT_RULES} onFiles={onFiles} label={t("replace")} disabled={disabled} />
      <DocumentConsent />
    </SellerSection>
  );
}
