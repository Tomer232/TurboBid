import { useTranslations } from "next-intl";
import { BIDI_TAGS, Foreign } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type {
  DocumentFactOut,
  DocumentType,
  ListingDocumentOut,
  ListingFactOut,
} from "@/lib/api/types";

/** What a badge needs of a document to name it as a source. */
export type EvidenceDocument = Pick<ListingDocumentOut, "document_type" | "facts">;

export type FactSource =
  | { kind: "document"; documentType: DocumentType; fact: DocumentFactOut }
  | { kind: "registry"; asOf: string; fact: ListingFactOut }
  | { kind: "seller"; fact: ListingFactOut };

/** Where each fact of a listing comes from, by fact id: its document, the registry or the
 * seller, with the fact itself. */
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
    fact.source === "registry" ? { kind: "registry", asOf: fact.as_of, fact } : { kind: "seller", fact },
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

/** A document as a source: its type, and the page when it is known. */
export function DocumentPage({ documentType, page }: { documentType: DocumentType; page: number | null }) {
  const t = useTranslations();
  if (page === null) return t(`document_types.${documentType}`);
  return t.rich("badges.source_document", {
    type: t(`document_types.${documentType}`),
    page,
    ...BIDI_TAGS,
  });
}

/** C-12.a: the line naming where a fact comes from: its document and page, the registry and
 * its data date, or the seller. Answers to questions cite facts with the same line (Q-5.a). */
export function FactSourceLine({ source }: { source: FactSource }) {
  const t = useTranslations("badges");
  const formats = useFormats();
  if (source.kind === "document") {
    return <DocumentPage documentType={source.documentType} page={source.fact.page} />;
  }
  if (source.kind === "registry") {
    return t.rich("source_registry", { date: formats.date(source.asOf), ...BIDI_TAGS });
  }
  return t("source_seller");
}

/** C-12.a: where a reason comes from. A document fact shows its document type, quote and
 * page; a registry fact, the registry and its data date; a seller fact, the seller. A fact
 * the listing does not list shows no source. */
export function ReasonSources({ factIds, factSources }: ReasonSourcesProps) {
  const lines = new Map(
    factIds.flatMap((id) => {
      const source = factSources.get(id);
      return source ? [[lineKey(id, source), source] as const] : [];
    }),
  );
  if (lines.size === 0) return null;

  return (
    <ul className="type-body-sm mt-1 flex flex-col gap-1 text-ink-muted">
      {[...lines].map(([key, source]) => (
        <li key={key}>
          <FactSourceLine source={source} />
          {source.kind === "document" && source.fact.quote && (
            <q className="mt-1 block border-s-2 border-line-strong ps-2 text-ink">
              <Foreign>{source.fact.quote}</Foreign>
            </q>
          )}
        </li>
      ))}
    </ul>
  );
}
