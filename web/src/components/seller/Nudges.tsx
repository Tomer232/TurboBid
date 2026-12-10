"use client";

import { useTranslations } from "next-intl";
import { inBadgeOrder } from "@/components/badges/badge-order";
import type { DocumentType, SellerBadgeOut } from "@/lib/api/types";
import { DOCUMENT_RULES } from "@/lib/file-rules";
import { DocumentConsent } from "./DocumentConsent";
import { FileButton } from "./FileButton";
import { RowCard } from "./RowCard";
import { SellerSection } from "./SellerSection";

const NUDGE_ROW = "flex-wrap items-center gap-2 gap-x-4";

interface MileageNudgesProps {
  types: DocumentType[];
  onFiles: (files: File[]) => void;
}

/** ME-13 (spec 019): the documents that would confirm a mileage the seller reported. */
function MileageNudges({ types, onFiles }: MileageNudgesProps) {
  const t = useTranslations();
  return (
    <section className="flex flex-col gap-2" aria-labelledby="mileage-nudges-heading">
      <h3 id="mileage-nudges-heading" className="type-body">
        <strong>{t("seller.mileage_nudges_heading")}</strong>
      </h3>
      <ul className="flex flex-col gap-2">
        {types.map((type) => {
          const typeName = t(`document_types.${type}`);
          return (
            <RowCard key={type} data-mileage-nudge={type} cardClassName={NUDGE_ROW}>
              <p>{t("seller.mileage_nudge", { type: typeName })}</p>
              <FileButton label={t("seller.upload_nudge", { type: typeName })} rules={DOCUMENT_RULES} onFiles={onFiles} />
            </RowCard>
          );
        })}
      </ul>
    </section>
  );
}

interface NudgesProps {
  badges: SellerBadgeOut[];
  mileageNudges: DocumentType[];
  onFiles: (files: File[]) => void;
}

/** C-13: which document would improve which badge, each with a way to upload it; then, under
 * their own heading, the documents that would confirm the mileage (ME-13). */
export function Nudges({ badges, mileageNudges, onFiles }: NudgesProps) {
  const t = useTranslations();
  const nudges = inBadgeOrder(badges).filter((badge) => badge.nudges.length > 0);
  if (nudges.length === 0 && mileageNudges.length === 0) return null;

  return (
    <SellerSection headingId="nudges-heading" heading={t("seller.nudges_heading")}>
      {nudges.map(({ badge, nudges: types }) => (
        <section key={badge} className="flex flex-col gap-2" aria-label={t(`badges.${badge}`)}>
          <h3 className="type-body"><strong>{t(`badges.${badge}`)}</strong></h3>
          <ul className="flex flex-col gap-2">
            {types.map((type) => {
              const typeName = t(`document_types.${type}`);
              return (
                <RowCard key={type} data-nudge={type} cardClassName={NUDGE_ROW}>
                  <p>{type === "claims_report" ? t("seller.claims_report_nudge") : t("seller.nudge", { type: typeName })}</p>
                  <FileButton label={t("seller.upload_nudge", { type: typeName })} rules={DOCUMENT_RULES} onFiles={onFiles} />
                </RowCard>
              );
            })}
          </ul>
        </section>
      ))}
      {mileageNudges.length > 0 && <MileageNudges types={mileageNudges} onFiles={onFiles} />}
      <DocumentConsent />
    </SellerSection>
  );
}
