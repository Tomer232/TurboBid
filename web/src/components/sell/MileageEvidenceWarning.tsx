import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import styles from "./sell.module.css";

/** L-14, spec 022 MU-10: with no registry reading, the seller's mileage is their word only;
 * the seller is told what that costs and which documents back it. A note, not an error: the
 * form goes on and the listing can go live. */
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
