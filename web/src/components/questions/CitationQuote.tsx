import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { FactSource } from "@/components/badges/ReasonSources";
import { FactValue, useFactLabel } from "@/components/listing/FactValue";
import { Foreign } from "@/components/text/Bidi";
import type { CitationOut } from "@/lib/api/types";

const QUOTE_CLASS = "block border-s-2 border-agent-ink/50 ps-2 font-mono text-[14px] text-ink wrap-anywhere";

/** agent-service names a cited fact `fact:<fact id>`, the id the listing's facts carry. */
export function citedFactId(sourceId: string): string {
  return sourceId.replace(/^fact:/, "");
}

/** Spec 033 CL-2: use the registry enum labels alongside the listing's fact formatting. */
function CitedValue({ fact }: { fact: FactSource["fact"] }): ReactNode {
  const enums = useTranslations("enums");
  const enumKey = `${fact.name}.${fact.value}`;
  if (typeof fact.value !== "boolean" && enums.has(enumKey)) return enums(enumKey);
  return <FactValue fact={fact} />;
}

interface CitationQuoteProps {
  citation: CitationOut;
  factSources: Map<string, FactSource>;
}

/** Q-5.a, spec 033 CL-1 to CL-3: what a citation quotes. A fact the listing lists, whose name
 * the catalogue labels, reads as its label and value; any other citation shows its stored
 * quote, as text and never as HTML. */
export function CitationQuote({ citation, factSources }: CitationQuoteProps) {
  const factLabel = useFactLabel();
  const fact = citation.kind === "fact" ? factSources.get(citedFactId(citation.source_id))?.fact : undefined;
  const label = fact ? factLabel(fact.name) : null;
  if (fact && label) {
    return (
      <span className={QUOTE_CLASS} data-testid="cited-fact">
        {label}: <CitedValue fact={fact} />
      </span>
    );
  }
  return (
    <q className={QUOTE_CLASS}>
      <Foreign>{citation.quote}</Foreign>
    </q>
  );
}
