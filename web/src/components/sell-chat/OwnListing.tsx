"use client";

import { useLocale, useTranslations } from "next-intl";
import { useUnsavedChanges } from "@/components/announcements/AnnouncementsProvider";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { StatusPill } from "@/components/seller/StatusPill";
import { STANDALONE_LINK } from "@/components/seller/standalone-link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { updateListing } from "@/lib/api/listing-browser";
import type { ListingPatchIn, SellDraft, SellerListingOut } from "@/lib/api/types";
import { titleInLocale } from "@/lib/localized-text";
import { DraftValues } from "./DraftValues";
import { isEditable, type SellConversation } from "./useSellChat";

const LINK_ROW = "flex flex-wrap gap-2 gap-x-4";

interface OwnListingProps {
  listing: SellerListingOut;
  /** The listing's values with what was typed in the chat on top (SL-5.5). */
  draft: SellDraft;
}

/** Spec 024 SW-10, Q-19: a car the seller already has open, with its status. A draft or a
 * failed check shows its values and opens the draft page; checking and live listings link to their pages. */
export function OwnListing({ listing, draft }: OwnListingProps) {
  const t = useTranslations("sell_chat");
  const locale = useLocale();
  const editable = isEditable(listing);
  return (
    <Card className="gap-3 border-ink p-4">
      <div className="flex flex-wrap items-center gap-2 gap-x-4">
        <p dir="auto" className="foreign font-semibold wrap-anywhere">
          {titleInLocale(listing.title, locale)}
        </p>
        <StatusPill status={listing.status} />
      </div>
      <p>{editable ? t(listing.status === "draft" ? "own_draft" : "own_check_failed") :
        t(listing.status === "live" ? "own_live" : "own_listed")}</p>
      {editable && <DraftValues draft={{ ...draft, plate: listing.plate }} />}
      <p className={LINK_ROW}>
        {editable ? (
          <Link href={`/sell/${listing.id}`} className={STANDALONE_LINK}>{t("open_draft")}</Link>
        ) : (
          <>
            <Link href={`/listings/${listing.id}`} className={STANDALONE_LINK}>{t("car_page")}</Link>
            <Link href={`/sell/${listing.id}`} className={STANDALONE_LINK}>{t("seller_page")}</Link>
          </>
        )}
      </p>
    </Card>
  );
}

const PATCHABLE = ["mileage", "starting_price", "reserve_price", "duration"] as const;

/** Only the values the chat changed, so nothing else of the listing is written. */
export function changedFields(listing: SellerListingOut, draft: SellDraft): ListingPatchIn {
  const changed = PATCHABLE.filter((field) => draft[field] !== undefined && draft[field] !== listing[field]);
  return Object.fromEntries(changed.map((field) => [field, draft[field]])) as ListingPatchIn;
}

interface SaveChangesProps {
  listing: SellerListingOut;
  draft: SellDraft;
  /** The chat that keeps the save on its way across a remount. */
  chat: Pick<SellConversation, "saved" | "write" | "writing" | "writeProblem">;
}

/** SW-10: writes the values typed in the chat to the seller's own draft. */
export function SaveChanges({ listing, draft, chat }: SaveChangesProps) {
  const t = useTranslations("sell_chat");
  // NEW-2: the chat keeps typed values only in this page, so View asks before they are lost.
  useUnsavedChanges(Object.keys(changedFields(listing, draft)).length > 0);

  function save() {
    void chat.write(() => updateListing(listing.id, changedFields(listing, draft)), chat.saved);
  }

  return (
    <div className="flex flex-col gap-2">
      {chat.writeProblem && <ProblemMessage problem={chat.writeProblem} />}
      <div>
        <Button type="button" disabled={chat.writing} onClick={save}>
          {chat.writing ? t("saving") : t("save_changes")}
        </Button>
      </div>
    </div>
  );
}
