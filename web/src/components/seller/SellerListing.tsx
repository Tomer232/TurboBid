"use client";

import { useLocale, useTranslations } from "next-intl";
import { BadgeList } from "@/components/badges/BadgeList";
import type { EvidenceDocument } from "@/components/badges/ReasonSources";
import { ColourCheck } from "@/components/listing/ColourCheck";
import { Link } from "@/i18n/navigation";
import type { SellerListingDetailOut, SellerListingDocumentOut } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import { CheckProgress } from "./CheckProgress";
import { ListingFiles } from "./ListingFiles";
import { StatusPill } from "./StatusPill";

/** The documents a badge reason can cite: those that were read as a known type. */
function evidenceDocuments(documents: SellerListingDocumentOut[]): EvidenceDocument[] {
  return documents.flatMap(({ document_type, facts }) => (document_type ? [{ document_type, facts }] : []));
}

interface SellerListingProps {
  listing: SellerListingDetailOut;
  reload: () => Promise<void>;
}

/** W-3, second half: the listing's status and what the seller can do in it. A draft or a
 * failed check, what is still missing (W-12). Checking, each document's progress (C-15).
 * Live, the badges as on the public page (W-2) and the nudges (C-13). */
export function SellerListing({ listing, reload }: SellerListingProps) {
  const t = useTranslations("seller");
  const locale = useLocale();
  const { status } = listing;
  const evaluated = status === "live" || status === "closed";

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 gap-x-4">
        <h1 dir="auto" className="type-h1 foreign wrap-anywhere">
          {inLocale(listing.title, locale)}
        </h1>
        <StatusPill status={status} />
      </div>
      {status === "checking" && (
        <>
          <p role="status">{t("checking_intro")}</p>
          <CheckProgress documents={listing.documents} />
        </>
      )}
      {status === "live" && <p>{t("live_intro")}</p>}
      {evaluated && (
        <>
          <BadgeList
            badges={listing.badges}
            documents={evidenceDocuments(listing.documents)}
            facts={listing.facts}
          />
          <ColourCheck check={listing.colour_check} photos={listing.photos} />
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
