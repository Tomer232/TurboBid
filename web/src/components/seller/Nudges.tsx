"use client";

import { useTranslations } from "next-intl";
import { inBadgeOrder } from "@/components/badges/badge-order";
import { useFormats } from "@/i18n/format";
import type { BadgeName, DocumentType, SellerBadgeOut } from "@/lib/api/types";
import { DOCUMENT_RULES } from "@/lib/file-rules";
import { FileButton } from "./FileButton";
import { RowCard } from "./RowCard";
import { SellerSection } from "./SellerSection";

const NUDGE_ROW = "flex-wrap items-center gap-2 gap-x-4";

/** Each document type a badge asks for, once, with the badges it would improve. */
function nudgesByDocumentType(badges: SellerBadgeOut[]): [DocumentType, BadgeName[]][] {
  const byType = new Map<DocumentType, BadgeName[]>();
  for (const badge of inBadgeOrder(badges)) {
    for (const type of badge.nudges) byType.set(type, [...(byType.get(type) ?? []), badge.badge]);
  }
  return [...byType];
}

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
  const formats = useFormats();
  const nudges = nudgesByDocumentType(badges);
  if (nudges.length === 0 && mileageNudges.length === 0) return null;

  return (
    <SellerSection headingId="nudges-heading" heading={t("seller.nudges_heading")}>
      {nudges.length > 0 && (
        <ul className="flex flex-col gap-2">
          {nudges.map(([type, badgeNames]) => {
            const typeName = t(`document_types.${type}`);
            return (
              <RowCard key={type} data-nudge={type} cardClassName={NUDGE_ROW}>
                <p>
                  {t("seller.nudge", {
                    type: typeName,
                    badges: formats.list(badgeNames.map((badge) => t(`badges.${badge}`))),
                  })}
                </p>
                <FileButton label={t("seller.upload_nudge", { type: typeName })} rules={DOCUMENT_RULES} onFiles={onFiles} />
              </RowCard>
            );
          })}
        </ul>
      )}
      {mileageNudges.length > 0 && <MileageNudges types={mileageNudges} onFiles={onFiles} />}
    </SellerSection>
  );
}
