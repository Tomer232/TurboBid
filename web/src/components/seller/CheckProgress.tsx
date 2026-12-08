import { CircleAlert, CircleCheck, Clock, FileSearch, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Foreign } from "@/components/text/Bidi";
import type { DocumentCheckStatus, SellerListingDocumentOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { FileRowBody, RowCard } from "./RowCard";
import { SellerSection } from "./SellerSection";

const ICONS: Record<DocumentCheckStatus, LucideIcon> = {
  pending: Clock,
  reading: FileSearch,
  done: CircleCheck,
  failed: CircleAlert,
};

/** CP-4 (spec 016): while the listing is `checking`, each document with where it is in the
 * check, in words and icon. The page's poll refreshes it. Documents that do not carry a
 * check status yet are left out, so nothing shows until listing-service sends it. */
export function CheckProgress({ documents }: { documents: SellerListingDocumentOut[] }) {
  const t = useTranslations();
  const tracked = documents.flatMap((document) =>
    document.check_status ? [{ document, status: document.check_status }] : [],
  );
  if (tracked.length === 0) return null;

  return (
    <SellerSection headingId="check-progress-heading" heading={t("seller.check_progress.heading")}>
      <ul className="flex flex-col gap-2">
        {tracked.map(({ document, status }) => {
          const Icon = ICONS[status];
          return (
            <RowCard key={document.id} data-check-status={status} cardClassName="items-start gap-4">
              <FileRowBody>
                <span>
                  <Foreign>{document.original_filename}</Foreign>
                  {document.document_type && (
                    <span className="text-ink-muted"> ({t(`document_types.${document.document_type}`)})</span>
                  )}
                </span>
                {/* A document's place in the check, icon and words together. */}
                <span
                  role="status"
                  aria-label={document.original_filename}
                  className={cn(
                    "type-body-sm inline-flex items-center gap-1",
                    status === "failed" ? "text-flag" : "text-ink-muted",
                  )}
                >
                  <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                  {t(`seller.check_progress.${status}`)}
                </span>
              </FileRowBody>
            </RowCard>
          );
        })}
      </ul>
    </SellerSection>
  );
}
