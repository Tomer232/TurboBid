import { useTranslations } from "next-intl";
import type { ListingStatus } from "@/lib/api/types";
import styles from "./seller.module.css";

/** A listing's status in words on its tint (design README, Status pill). */
export function StatusPill({ status }: { status: ListingStatus }) {
  const t = useTranslations("listing_status");
  return (
    <span className={`${styles.pill} ${styles[status]} type-label`} data-status={status}>
      {t(status)}
    </span>
  );
}
