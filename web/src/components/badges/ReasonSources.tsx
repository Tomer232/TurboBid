import { useTranslations } from "next-intl";
import { BIDI_TAGS, Foreign } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type {
  DocumentFactOut,
  DocumentType,
  ListingDocumentOut,
  ListingFactOut,
} from "@/lib/api/types";
import styles from "./badges.module.css";

/** What a badge needs of a document to name it as a source. */
export type EvidenceDocument = Pick<ListingDocumentOut, "document_type" | "facts">;

export type FactSource =
  | { kind: "document"; documentType: DocumentType; fact: DocumentFactOut }
  | { kind: "registry"; asOf: string }
  | { kind: "seller" };

/** Where each fact of a listing comes from, by fact id: its document, the registry or the
 * seller. */
export function indexFactSources(
  documents: EvidenceDocument[],
  facts: ListingFactOut[],
): Map<string, FactSource> {
  const fromDocuments = documents.flatMap((document) =>
    document.facts.map((fact): [string, FactSource] => [
      fact.id,
      { kind: "document", documentType: document.document_type, fact },
    ]),
  );
  const fromRegistryOrSeller = facts.map((fact): [string, FactSource] => [
    fact.id,
    fact.source === "registry" ? { kind: "registry", asOf: fact.as_of } : { kind: "seller" },
  ]);
  return new Map([...fromDocuments, ...fromRegistryOrSeller]);
}

/** One line per document fact, but one line for the registry facts of one date and one for
 * the seller, however many of their facts a reason cites. */
function lineKey(factId: string, source: FactSource): string {
  if (source.kind === "document") return factId;
  if (source.kind === "registry") return `registry-${source.asOf}`;
  return "seller";
}

interface ReasonSourcesProps {
  factIds: string[];
  factSources: Map<string, FactSource>;
}

/** C-12.a: where a reason comes from. A document fact shows its document type, quote and
 * page; a registry fact, the registry and its data date; a seller fact, the seller. A fact
 * the listing does not list shows no source. */
export function ReasonSources({ factIds, factSources }: ReasonSourcesProps) {
  const t = useTranslations();
  const formats = useFormats();
  const lines = new Map(
    factIds.flatMap((id) => {
      const source = factSources.get(id);
      return source ? [[lineKey(id, source), source] as const] : [];
    }),
  );
  if (lines.size === 0) return null;

  return (
    <ul className={`${styles.sources} type-body-sm`}>
      {[...lines].map(([key, source]) => (
        <li key={key}>
          {source.kind === "document" && (
            <>
              {source.fact.page === null
                ? t(`document_types.${source.documentType}`)
                : t.rich("badges.source_document", {
                    type: t(`document_types.${source.documentType}`),
                    page: source.fact.page,
                    ...BIDI_TAGS,
                  })}
              {source.fact.quote && (
                <q className={styles.quote}>
                  <Foreign>{source.fact.quote}</Foreign>
                </q>
              )}
            </>
          )}
          {source.kind === "registry" &&
            t.rich("badges.source_registry", { date: formats.date(source.asOf), ...BIDI_TAGS })}
          {source.kind === "seller" && t("badges.source_seller")}
        </li>
      ))}
    </ul>
  );
}
