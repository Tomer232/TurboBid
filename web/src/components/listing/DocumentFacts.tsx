import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { ListingDocumentOut } from "@/lib/api/types";
import { GroupedDocumentFacts } from "./GroupedDocumentFacts";

/** W-2: the facts read from the listing's documents and verified. Never a file name
 * (NF-24.a): the public answer does not carry one. */
export function DocumentFacts({ documents }: { documents: ListingDocumentOut[] }) {
  const t = useTranslations();
  const formats = useFormats();

  return (
    <section className="flex max-w-reading flex-col gap-2" aria-labelledby="documents-heading">
      <h2 id="documents-heading" className="type-h2">
        {t("listing.documents_heading")}
      </h2>
      {documents.length === 0 ? (
        <p className="text-ink-muted">{t("listing.no_documents")}</p>
      ) : (
        documents.map((document) => (
          <article key={document.id}>
            <Card className="gap-2 border-ink/40 p-4">
              <h3 className="type-body">
                <strong>{t(`document_types.${document.document_type}`)}</strong>
              </h3>
              <p className="type-body-sm text-ink-muted">
                {t.rich(document.issue_date_found ? "listing.issued_on" : "listing.uploaded_on", {
                  date: formats.date(document.issue_date),
                  ...BIDI_TAGS,
                })}
              </p>
              <GroupedDocumentFacts facts={document.facts} showEvidence />
            </Card>
          </article>
        ))
      )}
    </section>
  );
}
