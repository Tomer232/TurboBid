import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { FactSource } from "@/components/badges/ReasonSources";
import { CLAIM_FIELD, useFactLabel } from "@/components/listing/FactValue";
import { Foreign } from "@/components/text/Bidi";
import type { CitationOut } from "@/lib/api/types";

const QUOTE_CLASS = "block border-s-2 border-line-strong ps-2 text-ink wrap-anywhere";

/** agent-service names a cited fact `fact:<fact id>`, the id the listing's facts carry. */
export function citedFactId(sourceId: string): string {
  return sourceId.replace(/^fact:/, "");
}

/** Spec 033 CL-2: a value as the page already words it: yes or no, an enum's label, a
 * finding or a claim's damage; anything else as stored, isolated for bidi. */
function CitedValue({ name, value }: { name: string; value: boolean | number | string }): ReactNode {
  const values = useTranslations("fact_values");
  const enums = useTranslations("enums");
  if (typeof value === "boolean") return values(value ? "yes" : "no");
  if (enums.has(`${name}.${value}`)) return enums(`${name}.${value}`);
  if (name.startsWith("finding.") && values.has(`finding.${value}`)) return values(`finding.${value}`);
  if (CLAIM_FIELD.exec(name)?.[2] === "damage_type" && values.has(`damage_type.${value}`)) {
    return values(`damage_type.${value}`);
  }
  return <Foreign>{String(value)}</Foreign>;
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
        {label}: <CitedValue name={fact.name} value={fact.value} />
      </span>
    );
  }
  return (
    <q className={QUOTE_CLASS}>
      <Foreign>{citation.quote}</Foreign>
    </q>
  );
}
