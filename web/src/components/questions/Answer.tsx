"use client";

import { Car, ChevronDown, ScanText } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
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

/** RV-9.a: every sentence's citations in one list; a quote two sentences share is listed once. */
function answerCitations(sentences: SentenceOut[]): CitationOut[] {
  const seen = new Set<string>();
  return sentences.flatMap((sentence) => sentence.citations).filter((citation) => {
    const key = `${citation.source_id}\n${citation.quote}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface AnswerProps {
  sentences: SentenceOut[];
  factSources: Map<string, FactSource>;
  /** Spec 034 PP-11: the sources answered only part of the question. */
  answersInPart: boolean;
}

/** Q-5.a, RV-9.a: an answer, then the first quote behind it and where it comes from; a toggle
 * shows the other quotes. A quote about the car's model is labelled as such. When it answers
 * only part of the question, it sits on the verified tint, apart from the rest (spec 034 PP-11). */
export function Answer({ sentences, factSources, answersInPart }: AnswerProps) {
  const t = useTranslations("questions");
  const [allSources, setAllSources] = useState(false);
  const citationsId = useId();
  const citations = answerCitations(sentences);

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-sm px-4 py-3",
        // Lilac is the agent's colour; an answer to part of the question keeps the verified tint (PP-11).
        answersInPart ? "bg-verified-tint" : "bg-agent",
      )}
      data-testid="cited-answer"
    >
      <p className="type-label inline-flex items-center gap-1.5 text-agent-ink">
        <ScanText size={15} strokeWidth={1.75} aria-hidden="true" />
        {t("answered_from_sources")}
      </p>
      <p dir="auto" className="foreign">
        {sentences.map((sentence) => sentence.text).join(" ")}
      </p>
      <ul id={citationsId} className="type-body-sm flex flex-col gap-2 text-agent-ink">
        {citations.map((citation, index) => (
          <li key={index} data-kind={citation.kind} hidden={index > 0 && !allSources}>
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
      {citations.length > 1 && (
        <button
          type="button"
          className="type-body-sm inline-flex min-h-11 w-fit cursor-pointer items-center gap-1.5 font-semibold text-ink"
          aria-expanded={allSources}
          aria-controls={citationsId}
          onClick={() => setAllSources(!allSources)}
        >
          {allSources ? t("fewer_sources") : t("more_sources", { count: citations.length - 1 })}
          <ChevronDown size={14} strokeWidth={2.5} aria-hidden="true" className={cn(allSources && "rotate-180")} />
        </button>
      )}
    </div>
  );
}
