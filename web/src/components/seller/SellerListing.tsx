"use client";

import { useTranslations } from "next-intl";
import { BadgeList } from "@/components/badges/BadgeList";
import type { EvidenceDocument } from "@/components/badges/ReasonSources";
import { Link } from "@/i18n/navigation";
import type { SellerListingDetailOut, SellerListingDocumentOut } from "@/lib/api/types";
import { CheckFailed } from "./CheckFailed";
import { CheckProgress } from "./CheckProgress";
import { ListingFiles } from "./ListingFiles";
import { StatusPill } from "./StatusPill";
import styles from "./seller.module.css";

/** The documents a badge reason can cite: those that were read as a known type. */
function evidenceDocuments(documents: SellerListingDocumentOut[]): EvidenceDocument[] {
  return documents.flatMap(({ document_type, facts }) => (document_type ? [{ document_type, facts }] : []));
}

interface SellerListingProps {
  listing: SellerListingDetailOut;
  reload: () => Promise<void>;
}

/** W-3, second half: the listing's status and what the seller can do in it. Checking, each
 * document's progress (C-15). Live, the badges as on the public page (W-2) and the nudges
 * (C-13). */
export function SellerListing({ listing, reload }: SellerListingProps) {
  const t = useTranslations("seller");
  const { status } = listing;
  const evaluated = status === "live" || status === "closed";

  return (
    <>
      <div className={styles.heading}>
        <h1 dir="auto" className="type-h1 foreign">
          {listing.title}
        </h1>
        <StatusPill status={status} />
      </div>
      {status === "draft" && <p>{t("draft_intro")}</p>}
      {status === "checking" && (
        <>
          <p role="status">{t("checking_intro")}</p>
          <CheckProgress documents={listing.documents} />
        </>
      )}
      {status === "check_failed" && <CheckFailed reason={listing.status_reason} />}
      {status === "live" && <p>{t("live_intro")}</p>}
      {evaluated && (
        <>
          <BadgeList
            badges={listing.badges}
            documents={evidenceDocuments(listing.documents)}
            facts={listing.facts}
          />
          <p>
            <Link href={`/listings/${listing.id}`}>{t("public_page")}</Link>
          </p>
        </>
      )}
      {/* Remounted on every status change, so its rows start from the fresh listing. */}
      {status !== "checking" && status !== "closed" && (
        <ListingFiles key={status} listing={listing} onSubmitted={reload} />
      )}
    </>
  );
}
