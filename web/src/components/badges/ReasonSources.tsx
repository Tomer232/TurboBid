import { useTranslations } from "next-intl";
import { BIDI_TAGS, Foreign } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { DocumentFactOut, DocumentType, ListingDocumentOut } from "@/lib/api/types";
import styles from "./badges.module.css";

export interface DocumentFactSource {
  documentType: DocumentType;
  fact: DocumentFactOut;
}

/** Every verified document fact of a listing by its id, with the type of its document. */
export function indexDocumentFacts(
  documents: ListingDocumentOut[],
): Map<string, DocumentFactSource> {
  return new Map(
    documents.flatMap((document) =>
      document.facts.map((fact) => [fact.id, { documentType: document.document_type, fact }]),
    ),
  );
}

interface ReasonSourcesProps {
  factIds: string[];
  documentFacts: Map<string, DocumentFactSource>;
  registryDataDate: string | null;
}

/** C-12.a: where a reason comes from. A document fact shows its document type, quote and
 * page. The public listing lists document facts only, so any other fact is shown as the
 * registry's, dated by the listing's registry data date. */
export function ReasonSources({ factIds, documentFacts, registryDataDate }: ReasonSourcesProps) {
  const t = useTranslations();
  const formats = useFormats();
  if (factIds.length === 0) return null;

  const fromDocuments = factIds.flatMap((id) => documentFacts.get(id) ?? []);
  const fromRegistry = fromDocuments.length < factIds.length;

  return (
    <ul className={`${styles.sources} type-body-sm`}>
      {fromDocuments.map(({ documentType, fact }) => (
        <li key={fact.id}>
          {fact.page === null
            ? t(`document_types.${documentType}`)
            : t.rich("badges.source_document", {
                type: t(`document_types.${documentType}`),
                page: fact.page,
                ...BIDI_TAGS,
              })}
          {fact.quote && (
            <q className={styles.quote}>
              <Foreign>{fact.quote}</Foreign>
            </q>
          )}
        </li>
      ))}
      {fromRegistry && (
        <li>
          {registryDataDate
            ? t.rich("badges.source_registry", { date: formats.date(registryDataDate), ...BIDI_TAGS })
            : t("badges.source_registry_undated")}
        </li>
      )}
    </ul>
  );
}
