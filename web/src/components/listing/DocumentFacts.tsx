import { useTranslations } from "next-intl";
import { BIDI_TAGS, Foreign } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ListingDocumentOut } from "@/lib/api/types";
import { FactValue, useFactName } from "./FactValue";
import styles from "./listing.module.css";

/** W-2: the facts read from the listing's documents and verified. Never a file name
 * (NF-24.a): the public answer does not carry one. */
export function DocumentFacts({ documents }: { documents: ListingDocumentOut[] }) {
  const t = useTranslations();
  const formats = useFormats();
  const factName = useFactName();

  return (
    <section className={styles.section} aria-labelledby="documents-heading">
      <h2 id="documents-heading" className="type-h2">
        {t("listing.documents_heading")}
      </h2>
      {documents.length === 0 ? (
        <p className={styles.muted}>{t("listing.no_documents")}</p>
      ) : (
        documents.map((document) => (
          <article key={document.id} className={styles.document}>
            <h3 className="type-body">
              <strong>{t(`document_types.${document.document_type}`)}</strong>
            </h3>
            <p className={`${styles.muted} type-body-sm`}>
              {t.rich(document.issue_date_found ? "listing.issued_on" : "listing.uploaded_on", {
                date: formats.date(document.issue_date),
                ...BIDI_TAGS,
              })}
            </p>
            <dl className={styles.factList}>
              {document.facts.map((fact) => (
                <div key={fact.id} className={styles.fact}>
                  <dt className={`${styles.muted} type-body-sm`}>{factName(fact.name)}</dt>
                  <dd>
                    <FactValue fact={fact} />
                    {fact.quote && (
                      <q className={`${styles.quote} type-body-sm`}>
                        <Foreign>{fact.quote}</Foreign>
                      </q>
                    )}
                    {fact.page !== null && (
                      <span className={`${styles.muted} type-body-sm`}>
                        {" "}
                        {t.rich("listing.page", { page: fact.page, ...BIDI_TAGS })}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        ))
      )}
    </section>
  );
}
