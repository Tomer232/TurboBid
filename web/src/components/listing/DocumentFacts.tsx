"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { DocumentFactOut, DocumentType, ListingDocumentOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { documentFactCatalogueKey } from "./document-fact-names";
import { FactValue } from "./FactValue";
import { GroupedDocumentFacts } from "./GroupedDocumentFacts";

const LIST_ID = "document-facts-list";

/** RV-8.d: the facts that tell each kind of document apart, by catalogue key, in reading order. */
const SUMMARY_FACTS: Record<DocumentType, string[]> = {
  vehicle_licence: ["colour", "use"],
  garage_invoice: ["service_visit.kind", "service_visit.odometer", "service_visit.date"],
  claims_report: ["claims_period.claims_count"],
  insurance_policy: ["policy_period.to"],
  inspection_report: ["inspection.date", "inspection.odometer"],
  odometer_photo: ["odometer"],
  other: [],
};

/** RV-8.d: the document's first fact for each of its type's summary keys. */
function summaryFacts(document: ListingDocumentOut): DocumentFactOut[] {
  return SUMMARY_FACTS[document.document_type].flatMap((key) => {
    const fact = document.facts.find((candidate) => documentFactCatalogueKey(candidate.name) === key);
    return fact ? [fact] : [];
  });
}

/** A summary fact: a count or an end date says what it counts or ends; the rest is its value. */
function SummaryFact({ fact }: { fact: DocumentFactOut }) {
  const t = useTranslations("listing");
  const formats = useFormats();
  const key = documentFactCatalogueKey(fact.name);
  if (key === "claims_period.claims_count" && typeof fact.value === "number") {
    return t("summary_claims", { count: fact.value });
  }
  if (key === "policy_period.to") {
    return t.rich("summary_valid_until", { date: formats.date(String(fact.value)), ...BIDI_TAGS });
  }
  return <FactValue fact={fact} />;
}

/** RV-8.a: one line on the document: its telling facts, then when it was issued. */
function DocumentSummary({ document }: { document: ListingDocumentOut }) {
  const t = useTranslations("listing");
  const formats = useFormats();
  return (
    <>
      {summaryFacts(document).map((fact) => (
        <span key={fact.id}>
          <SummaryFact fact={fact} />
          {" · "}
        </span>
      ))}
      {t.rich(document.issue_date_found ? "issued_on" : "uploaded_on", {
        date: formats.date(document.issue_date),
        ...BIDI_TAGS,
      })}
    </>
  );
}

interface DocumentRowProps {
  document: ListingDocumentOut;
  open: boolean;
  onToggle: () => void;
}

/** RV-8.a, RV-8.b: the document's name and summary; opened, its facts with their quotes, in a
 * box that scrolls inside past about 150px. */
function DocumentRow({ document, open, onToggle }: DocumentRowProps) {
  const t = useTranslations("document_types");
  const factsId = `document-facts-${document.id}`;
  return (
    <li className="border-t border-line">
      <h3>
        <button
          type="button"
          className="flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 text-start"
          aria-expanded={open}
          aria-controls={factsId}
          onClick={onToggle}
        >
          <strong className="whitespace-nowrap">{t(document.document_type)}</strong>
          <span className="type-body-sm min-w-0 flex-1 truncate text-ink-muted">
            <DocumentSummary document={document} />
          </span>
          <ChevronDown size={16} strokeWidth={2.5} aria-hidden="true" className={cn("flex-none", open && "rotate-180")} />
        </button>
      </h3>
      {/* Focusable so a keyboard can scroll it. */}
      <div id={factsId} hidden={!open} tabIndex={0} className="max-h-[150px] overflow-y-auto px-4 pb-3">
        {open && <GroupedDocumentFacts facts={document.facts} showEvidence />}
      </div>
    </li>
  );
}

/** W-2, RV-8: the facts read from the listing's documents and verified, in one section that
 * starts as a single bar. Opened, one row per document; one row opens at a time. Never a file
 * name (NF-24.a): the public answer does not carry one. */
export function DocumentFacts({ documents }: { documents: ListingDocumentOut[] }) {
  const t = useTranslations("listing");
  const [open, setOpen] = useState(false);
  const [openDocument, setOpenDocument] = useState<string | null>(null);

  return (
    <section
      className="flex max-w-reading flex-col overflow-hidden rounded-md border border-line-strong bg-surface-1"
      aria-labelledby="documents-heading"
    >
      <h2>
        <button
          type="button"
          className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 text-start"
          aria-expanded={open}
          aria-controls={LIST_ID}
          onClick={() => setOpen(!open)}
        >
          <span id="documents-heading" className="type-h2">
            {t("documents_heading")}
          </span>
          <span className="type-body-sm flex-1 text-ink-muted">{t("document_count", { count: documents.length })}</span>
          <ChevronDown size={18} strokeWidth={2.5} aria-hidden="true" className={cn("flex-none", open && "rotate-180")} />
        </button>
      </h2>
      <div id={LIST_ID} hidden={!open}>
        {documents.length === 0 ? (
          <p className="border-t border-line px-4 py-3 text-ink-muted">{t("no_documents")}</p>
        ) : (
          <ul>
            {documents.map((document) => (
              <DocumentRow
                key={document.id}
                document={document}
                open={openDocument === document.id}
                onToggle={() => setOpenDocument(openDocument === document.id ? null : document.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
