"use client";

import { useTranslations } from "next-intl";
import { FactValue, useFactName } from "@/components/listing/FactValue";
import { Foreign } from "@/components/text/Bidi";
import type { DocumentOut, SellerDocumentFactOut, SellerListingDocumentOut } from "@/lib/api/types";
import { DOCUMENT_RULES } from "@/lib/file-rules";
import { FileButton } from "./FileButton";
import { SellerSection } from "./SellerSection";
import { UploadRowFrame } from "./UploadRowFrame";
import type { Uploads } from "./useUploads";

/** A document just uploaded, or one the listing already had, with its reading. */
export type SellerDocument = DocumentOut | SellerListingDocumentOut;

/** NF-24.a: what was read from a document, verified or not; only its seller sees this. */
function ReadFacts({ facts }: { facts: SellerDocumentFactOut[] }) {
  const t = useTranslations("seller");
  const factName = useFactName();
  return (
    <dl className="type-body-sm flex flex-col gap-1">
      {facts.map((fact) => (
        <div key={fact.id}>
          <dt className="text-ink-muted">{factName(fact.name)}</dt>
          <dd>
            <FactValue fact={fact} />{" "}
            <span className={fact.status === "verified" ? "text-verified" : "text-seller"}>
              ({fact.status === "verified" ? t("fact_verified") : t("fact_unverified")})
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function DocumentStatus({ document }: { document: SellerDocument }) {
  const t = useTranslations();
  const type = "document_type" in document && document.document_type;
  return (
    <p className="type-body-sm text-ink-muted">
      {t(`seller.document_status.${document.status}`, {
        type: type ? t(`document_types.${type}`) : t("document_types.other"),
      })}
    </p>
  );
}

/** D-1, W-3: the listing's documents with their file names and what was read from them. */
export function DocumentUploads({ documents }: { documents: Uploads<SellerDocument> }) {
  const t = useTranslations("seller");
  return (
    <SellerSection headingId="documents-heading" heading={t("documents_heading")}>
      <p className="type-body-sm text-ink-muted">{t("documents_hint")}</p>
      <ul className="flex flex-col gap-2">
        {documents.rows.map((row) => {
          const name = row.fileName ?? row.item?.original_filename ?? "";
          return (
            <UploadRowFrame key={row.key} row={row} name={name} onDelete={documents.remove}>
              <Foreign>{name}</Foreign>
              {row.item && <DocumentStatus document={row.item} />}
              {row.item && "facts" in row.item && row.item.facts.length > 0 && (
                <ReadFacts facts={row.item.facts} />
              )}
            </UploadRowFrame>
          );
        })}
      </ul>
      <div>
        <FileButton label={t("add_documents")} rules={DOCUMENT_RULES} onFiles={documents.add} />
      </div>
    </SellerSection>
  );
}
