import { CircleAlert, CircleCheck, Clock, FileSearch, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Foreign } from "@/components/text/Bidi";
import type { DocumentCheckStatus, SellerListingDocumentOut } from "@/lib/api/types";
import styles from "./seller.module.css";

const ICONS: Record<DocumentCheckStatus, LucideIcon> = {
  pending: Clock,
  reading: FileSearch,
  done: CircleCheck,
  failed: CircleAlert,
};

/** CP-4 (spec 016): while the listing is `checking`, each document with where it is in the
 * check, in words and icon. The page's poll refreshes it. Documents that do not carry a
 * check status yet are left out, so nothing shows until listing-service sends it. */
export function CheckProgress({ documents }: { documents: SellerListingDocumentOut[] }) {
  const t = useTranslations();
  const tracked = documents.flatMap((document) =>
    document.check_status ? [{ document, status: document.check_status }] : [],
  );
  if (tracked.length === 0) return null;

  return (
    <section className={styles.section} aria-labelledby="check-progress-heading">
      <h2 id="check-progress-heading" className="type-h2">
        {t("seller.check_progress.heading")}
      </h2>
      <ul className={styles.uploads}>
        {tracked.map(({ document, status }) => {
          const Icon = ICONS[status];
          return (
            <li key={document.id} className={styles.uploadRow} data-check-status={status}>
              <div className={styles.uploadBody}>
                <span>
                  <Foreign>{document.original_filename}</Foreign>
                  {document.document_type && (
                    <span className={styles.muted}> ({t(`document_types.${document.document_type}`)})</span>
                  )}
                </span>
                <span className={`${styles.checkStatus} ${status === "failed" ? styles.checkFailed : ""} type-body-sm`}>
                  <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                  {t(`seller.check_progress.${status}`)}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
