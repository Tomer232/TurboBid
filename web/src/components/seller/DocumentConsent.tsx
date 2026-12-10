import { useTranslations } from "next-intl";

/** CN-1 (spec 043): beside every document upload, who reads the files and what buyers never see. */
export function DocumentConsent() {
  const t = useTranslations("seller");
  return <p className="type-body-sm text-ink-muted">{t("document_consent")}</p>;
}
