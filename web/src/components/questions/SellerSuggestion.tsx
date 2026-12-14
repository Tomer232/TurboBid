import { useTranslations } from "next-intl";
import type { DocumentType } from "@/lib/api/types";

/** 059D BA-4: the document that would answer a forwarded question, as private guidance for
 * the listing's seller, in the seller's page language. The listing-service sends the type only
 * on the seller's own routes; "other" names no document, so it says nothing. */
export function SellerSuggestion({ documentType }: { documentType: DocumentType | null }) {
  const t = useTranslations();
  if (!documentType || documentType === "other") return null;
  return (
    <p className="type-body-sm text-ink-muted" data-testid="seller-suggestion">
      {t("questions.seller_suggestion", { type: t(`document_types.${documentType}`) })}
    </p>
  );
}
