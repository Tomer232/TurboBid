import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import styles from "./sell.module.css";

/** L-14, ME-10, ME-11 (spec 019): a never-tested car has no mileage in the registry, so the
 * seller is told which documents give one. A note, not an error: the form goes on. */
export function MileageEvidenceWarning() {
  const t = useTranslations("sell.odometer_warning");
  return (
    <div role="note" className={styles.warning}>
      <TriangleAlert aria-hidden="true" size={20} className={styles.warningIcon} />
      <div className={styles.warningText}>
        <p>
          <strong>{t("title")}</strong>
        </p>
        <p>{t("body")}</p>
      </div>
    </div>
  );
}
