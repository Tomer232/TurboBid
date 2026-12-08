"use client";

import { useTranslations } from "next-intl";
import type { Ref } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { ListingFiles, type ListingFilesHandle } from "@/components/seller/ListingFiles";
import { isSellerView } from "@/components/seller/SellerListingView";
import { useSellerListing } from "@/components/seller/useSellerListing";
import { useSession } from "@/components/session/SessionProvider";
import { useRouter } from "@/i18n/navigation";

interface ChatDraftProps {
  listingId: string;
  /** SW-14: the bar's icons add documents through this. */
  filesRef: Ref<ListingFilesHandle>;
}

/** Spec 024 SW-13, SW-15, Q-20: the draft page's own photos, documents, missing list and
 * Submit, inside the chat. They call the same routes; once submitted, the seller's page for
 * the listing shows the check's progress. */
export function ChatDraft({ listingId, filesRef }: ChatDraftProps) {
  const t = useTranslations("seller");
  const router = useRouter();
  const { user } = useSession();
  const { listing, problem } = useSellerListing(listingId, user ?? undefined);

  if (listing && isSellerView(listing)) {
    return (
      <ListingFiles
        ref={filesRef}
        listing={listing}
        onSubmitted={async () => router.push(`/sell/${listingId}`)}
      />
    );
  }
  if (problem) return <ProblemMessage problem={problem} />;
  return (
    <p role="status" className="text-ink-muted">
      {t("loading")}
    </p>
  );
}
