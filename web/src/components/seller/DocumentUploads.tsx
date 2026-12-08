"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { FactValue, useFactName } from "@/components/listing/FactValue";
import { Foreign } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { problemOf } from "@/lib/api/request";
import type { ListingStatus, Problem, SellerDocumentFactOut, SellerListingDocumentOut } from "@/lib/api/types";
import { DOCUMENT_RULES } from "@/lib/file-rules";
import { FileButton } from "./FileButton";
import { SellerSection } from "./SellerSection";
import { UploadRowFrame } from "./UploadRowFrame";
import { documentCheckActive } from "./useSellerListing";
import type { Uploads } from "./useUploads";

const SLOW_CHECK_MS = 30_000;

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

function SlowCheck({ reload }: { reload: () => Promise<void> }) {
  const t = useTranslations("seller");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_CHECK_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="status" className="type-body-sm text-ink-muted">{t("document_slow")}</p>
      <Button type="button" variant="secondary" onClick={reload}>{t("refresh_checks")}</Button>
    </div>
  );
}

function resultStatus(document: SellerListingDocumentOut, status: ListingStatus): string {
  if (status === "live" && documentCheckActive(document)) return document.check_status === "reading" ? "reading" : "queued";
  if (document.check_failure) return document.check_failure;
  if (document.check_status === "failed" && document.status === "uploaded") return "service_failure";
  if (document.status === "uploaded") return status === "closed" ? "stored" : "saved";
  return document.status;
}

interface DocumentResultProps {
  document: SellerListingDocumentOut | null;
  name: string;
  uploading: boolean;
  listingStatus: ListingStatus;
  reload: () => Promise<void>;
  onRecheck: (id: string) => Promise<void>;
}

function DocumentResult({ document, name, uploading, listingStatus, reload, onRecheck }: DocumentResultProps) {
  const t = useTranslations();
  const submitting = useRef(false);
  const [requestPending, setRequestPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const state = document ? resultStatus(document, listingStatus) : null;
  const active = state === "queued" || state === "reading";
  const hasResult = !active || document?.prior_result;
  const type = document?.document_type ? t(`document_types.${document.document_type}`) : t("document_types.other");
  const canRecheck = document && listingStatus === "live" && !active &&
    state !== "file_missing" && problem?.code !== "document_file_missing";

  async function recheck(): Promise<void> {
    if (!document || submitting.current) return;
    submitting.current = true;
    setRequestPending(true);
    setProblem(null);
    try {
      await onRecheck(document.id);
    } catch (error) {
      setProblem(problemOf(error));
      void reload();
    } finally {
      submitting.current = false;
      setRequestPending(false);
    }
  }

  const action = state === "read" ? "recheck" : "retry_check";
  const message = state
    ? t(`seller.document_status.${requestPending ? "requesting" : state}`, { type })
    : uploading ? t("seller.upload_in_progress") : null;
  return (
    <>
      <p role="status" aria-label={name} className="type-body-sm text-ink-muted empty:hidden">{message}</p>
      {state === "unreadable" && document && (
        <p className="type-body-sm text-ink-muted">
          {t(`seller.unreadable_reason.${document.unreadable_reason ?? "unknown"}`)}
        </p>
      )}
      {!active && state !== "read" && document?.document_type && !document.prior_result && (
        <p className="type-body-sm text-ink-muted">{t("seller.document_classification", { type })}</p>
      )}
      {hasResult && document?.prior_result && (
        <p className="type-body-sm text-ink-muted">{t("seller.prior_result", { type })}</p>
      )}
      {hasResult && document?.facts?.length ? <ReadFacts facts={document.facts} /> : null}
      {active && <SlowCheck key={document?.check_attempt} reload={reload} />}
      {problem && <ProblemMessage problem={problem} />}
      {(canRecheck || requestPending) && (
        <div>
          <Button
            type="button"
            variant="secondary"
            aria-label={t(`seller.${action}_file`, { name })}
            disabled={requestPending}
            onClick={recheck}
          >
            {t(`seller.${action}`)}
          </Button>
        </div>
      )}
    </>
  );
}

interface DocumentUploadsProps {
  documents: Uploads<SellerListingDocumentOut>;
  listingStatus: ListingStatus;
  reload: () => Promise<void>;
  onRecheck: (id: string) => Promise<void>;
}

/** D-1, W-3: the listing's documents with their file names and what was read from them. */
export function DocumentUploads({ documents, listingStatus, reload, onRecheck }: DocumentUploadsProps) {
  const t = useTranslations("seller");
  const changeable = listingStatus !== "closed";
  return (
    <SellerSection headingId="documents-heading" heading={t("documents_heading")}>
      {changeable && <p className="type-body-sm text-ink-muted">{t("documents_hint")}</p>}
      <ul className="flex flex-col gap-2">
        {documents.rows.map((row) => {
          const name = row.fileName ?? row.item?.original_filename ?? "";
          return (
            <UploadRowFrame key={row.key} row={row} name={name} onDelete={changeable ? documents.remove : undefined}>
              <Foreign>{name}</Foreign>
              <DocumentResult
                document={row.item}
                name={name}
                uploading={row.progress !== null}
                listingStatus={listingStatus}
                reload={reload}
                onRecheck={onRecheck}
              />
            </UploadRowFrame>
          );
        })}
      </ul>
      {changeable && (
        <div>
          <FileButton label={t("add_documents")} rules={DOCUMENT_RULES} onFiles={documents.add} />
        </div>
      )}
    </SellerSection>
  );
}
