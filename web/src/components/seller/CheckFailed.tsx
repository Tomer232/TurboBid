import { useTranslations } from "next-intl";
import { useFactName } from "@/components/listing/FactValue";
import { Ltr } from "@/components/text/Bidi";
import type { LicenceMismatch, StatusReason } from "@/lib/api/types";
import styles from "./seller.module.css";

/** C-2: each field the licence and the registry disagree on, the two values side by side. */
function MismatchTable({ fields }: { fields: LicenceMismatch[] }) {
  const t = useTranslations("seller");
  const factName = useFactName();
  return (
    <table className={`${styles.table} type-body-sm`}>
      <caption className="type-label">{t("mismatch_caption")}</caption>
      <thead>
        <tr>
          <th scope="col">{t("mismatch_field")}</th>
          <th scope="col">{t("mismatch_registry")}</th>
          <th scope="col">{t("mismatch_licence")}</th>
        </tr>
      </thead>
      <tbody>
        {fields.map((field) => (
          <tr key={field.name}>
            <th scope="row">{factName(field.name)}</th>
            <td>
              <Ltr>{field.registry}</Ltr>
            </td>
            <td>
              <Ltr>{field.licence}</Ltr>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** W-3, AC-25: why the check failed, worded from its code, and for a licence mismatch what
 * differs. */
export function CheckFailed({ reason }: { reason: StatusReason | null }) {
  const t = useTranslations("seller.check_failed");
  const code = reason?.code ?? "unknown";
  const fields = code === "licence_mismatch" ? (reason?.details?.fields ?? []) : [];
  return (
    <div role="alert" className={styles.failed}>
      <p>{t.has(code) ? t(code) : t("unknown")}</p>
      {fields.length > 0 && <MismatchTable fields={fields} />}
    </div>
  );
}
