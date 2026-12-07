"use client";

import { useTranslations } from "next-intl";
import { inBadgeOrder } from "@/components/badges/badge-order";
import { useFormats } from "@/i18n/format";
import type { BadgeName, DocumentType, SellerBadgeOut } from "@/lib/api/types";
import { DOCUMENT_RULES } from "@/lib/file-rules";
import { FileButton } from "./FileButton";
import styles from "./seller.module.css";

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
    <section className={styles.section} aria-labelledby="mileage-nudges-heading">
      <h3 id="mileage-nudges-heading" className="type-body">
        <strong>{t("seller.mileage_nudges_heading")}</strong>
      </h3>
      <ul className={styles.nudges}>
        {types.map((type) => {
          const typeName = t(`document_types.${type}`);
          return (
            <li key={type} className={styles.nudge} data-mileage-nudge={type}>
              <p>{t("seller.mileage_nudge", { type: typeName })}</p>
              <FileButton label={t("seller.upload_nudge", { type: typeName })} rules={DOCUMENT_RULES} onFiles={onFiles} />
            </li>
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
    <section className={styles.section} aria-labelledby="nudges-heading">
      <h2 id="nudges-heading" className="type-h2">
        {t("seller.nudges_heading")}
      </h2>
      {nudges.length > 0 && (
        <ul className={styles.nudges}>
          {nudges.map(([type, badgeNames]) => {
            const typeName = t(`document_types.${type}`);
            return (
              <li key={type} className={styles.nudge} data-nudge={type}>
                <p>
                  {t("seller.nudge", {
                    type: typeName,
                    badges: formats.list(badgeNames.map((badge) => t(`badges.${badge}`))),
                  })}
                </p>
                <FileButton label={t("seller.upload_nudge", { type: typeName })} rules={DOCUMENT_RULES} onFiles={onFiles} />
              </li>
            );
          })}
        </ul>
      )}
      {mileageNudges.length > 0 && <MileageNudges types={mileageNudges} onFiles={onFiles} />}
    </section>
  );
}
