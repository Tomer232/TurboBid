import { Car, ScanText } from "lucide-react";
import { useTranslations } from "next-intl";
import { DocumentPage, FactSourceLine, type FactSource } from "@/components/badges/ReasonSources";
import { Badge } from "@/components/ui/badge";
import type { CitationOut, SentenceOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { citedFactId, CitationQuote } from "./CitationQuote";

/** The document a citation points into: its type and page, or the seller's document when its
 * type is no longer known. */
function CitedDocument({ citation }: { citation: CitationOut }) {
  const t = useTranslations("questions");
  if (!citation.document_type) return t("source_document_unknown");
  return <DocumentPage documentType={citation.document_type} page={citation.page ?? null} />;
}

interface CitationSourceProps {
  citation: CitationOut;
  factSources: Map<string, FactSource>;
}

/** Q-5.a: where a citation's quote comes from. A fact is named as a badge reason names it
 * (C-12.a); a document by its type and page; a statement as the seller's, not verified. */
function CitationSource({ citation, factSources }: CitationSourceProps) {
  const t = useTranslations("questions");
  if (citation.kind === "fact") {
    const source = factSources.get(citedFactId(citation.source_id));
    if (source) return <FactSourceLine source={source} />;
    return citation.document_id ? <CitedDocument citation={citation} /> : null;
  }
  if (citation.kind === "document") return <CitedDocument citation={citation} />;
  if (citation.kind === "statement") return t("seller_statement");
  if (citation.kind === "badge") return t("source_badge");
  return t("source_model_stats");
}

interface AnswerProps {
  sentences: SentenceOut[];
  factSources: Map<string, FactSource>;
  /** Spec 034 PP-11: the sources answered only part of the question. */
  answersInPart: boolean;
}

/** Q-5.a: an answer, sentence by sentence, each with the quotes behind it and where each
 * quote comes from. A quote about the car's model is labelled as such. When it answers only
 * part of the question, it sits on the verified tint, apart from the rest (spec 034 PP-11). */
export function Answer({ sentences, factSources, answersInPart }: AnswerProps) {
  const t = useTranslations("questions");
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-sm px-4 py-3",
        // Lilac is the agent's colour; an answer to part of the question keeps the verified tint (PP-11).
        answersInPart ? "bg-verified-tint" : "bg-agent",
      )}
      data-testid="cited-answer"
    >
      <p className="type-label inline-flex items-center gap-1.5 text-agent-ink">
        <ScanText size={15} strokeWidth={1.75} aria-hidden="true" />
        {t("answered_from_sources")}
      </p>
      <ul className="flex flex-col gap-4">
        {sentences.map((sentence, sentenceIndex) => (
          <li key={sentenceIndex}>
            <p dir="auto" className="foreign">
              {sentence.text}
            </p>
            <ul className="type-body-sm mt-1.5 flex flex-col gap-2 text-agent-ink">
              {sentence.citations.map((citation, citationIndex) => (
                <li key={citationIndex} data-kind={citation.kind}>
                  <CitationQuote citation={citation} factSources={factSources} />
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <CitationSource citation={citation} factSources={factSources} />
                    {citation.scope === "model" && (
                      // "About this model": the design's model level, with its marker (W-9: never
                      // colour alone).
                      <Badge variant="model" className="normal-case [&>svg]:size-3.5!" data-scope="model">
                        <Car size={14} strokeWidth={1.5} aria-hidden="true" />
                        {t("about_model")}
                      </Badge>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
