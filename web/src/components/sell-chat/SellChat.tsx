"use client";

import { useLocale, useTranslations } from "next-intl";
import { TitleEditor } from "@/components/seller/TitleEditor";
import { useSession } from "@/components/session/SessionProvider";
import { Foreign } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import type { FixedDuration, Problem, SellerListingOut } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import { DURATIONS } from "@/lib/listing-fields";
import { cn } from "@/lib/utils";
import { ChatListingFiles } from "./ChatListingFiles";
import { ChatLineItem } from "./ChatLines";
import { SaveChanges } from "./OwnListing";
import { SellSummary, type ReadyDraft } from "./SellSummary";
import { useRevealNewest } from "./useRevealNewest";
import { isEditable, type SellConversation } from "./useSellChat";

const FIXED_DURATIONS = DURATIONS.filter((duration): duration is FixedDuration => duration !== "custom");

// 061F U5.4a: room kept under what the seller answers next, so scrolling to it, or tabbing to
// it, leaves it clear of the fixed composer and the 132px fade above it.
const CLEAR_OF_COMPOSER = "scroll-mb-40";

// Each line of the log comes into view below the sticky desktop header (77px).
const CLEAR_OF_HEADER = "[&>li]:scroll-mt-4 md:[&>li]:scroll-mt-24";

/** SW-7: the five lengths as buttons, each a turn with no text. */
function DurationButtons({ disabled, onChoose }: { disabled: boolean; onChoose: (duration: FixedDuration) => void }) {
  const t = useTranslations();
  return (
    <div role="group" aria-label={t("sell_chat.durations_label")} className={cn("flex flex-wrap gap-2", CLEAR_OF_COMPOSER)}>
      {FIXED_DURATIONS.map((duration) => (
        <Button key={duration} type="button" variant="secondary" disabled={disabled} onClick={() => onChoose(duration)}>
          {t(`sell.durations.${duration}`)}
        </Button>
      ))}
    </div>
  );
}

/** 059E AT-5: the draft's preview names it by its stored title, which buyers read as is for an
 * automatic or edited language, with Edit title collapsed. */
function DraftTitle({ listing, onSaved }: { listing: SellerListingOut; onSaved: (listing: SellerListingOut) => void }) {
  const t = useTranslations("sell_chat");
  const locale = useLocale();
  const { user } = useSession();
  return (
    <div className="flex flex-col gap-2">
      <p>
        {t("values.title")}: <Foreign>{inLocale(listing.title, locale)}</Foreign>
      </p>
      {/* A new draft or account starts a new editor, which drops the old one's late answer. */}
      <TitleEditor key={`${user?.id}:${listing.id}`} listing={listing} onSaved={onSaved} />
    </div>
  );
}

interface NextStepProps {
  chat: SellConversation;
  onProblem: (problem: Problem) => void;
}

/** What the seller can do now, under the log: add files to their own draft (SW-13) and save
 * what changed (SW-10), create the draft from the summary (SW-8), or pick a length (SW-7). */
function NextStep({ chat, onProblem }: NextStepProps) {
  const { turn, listing } = chat;
  if (listing && (isEditable(listing) || listing.status === "live")) {
    return (
      <>
        {isEditable(listing) && <DraftTitle listing={listing} onSaved={chat.retitled} />}
        {isEditable(listing) && turn?.ready && <SaveChanges listing={listing} draft={turn.draft} onSaved={chat.saved} />}
        <ChatListingFiles
          key={listing.id}
          listingId={listing.id}
          filesRef={chat.files}
          onDocumentTarget={chat.setDocumentTarget}
        />
      </>
    );
  }
  if (listing || !turn) return null;
  if (turn.ready && turn.car) {
    // `ready` means nothing is missing (SL-5.9).
    const draft = turn.draft as ReadyDraft;
    return <SellSummary key={JSON.stringify(draft)} draft={draft} car={turn.car} onCreated={chat.created} />;
  }
  if (turn.missing.includes("duration")) {
    const choose = async (duration: FixedDuration) => {
      const problem = await chat.chooseDuration(duration);
      if (problem) onProblem(problem);
    };
    return <DurationButtons disabled={chat.pending !== null} onChoose={choose} />;
  }
  return null;
}

interface SellChatProps {
  chat: SellConversation;
  onBack: () => void;
  /** A refusal of a step taken here, for the chat bar's thin card. */
  onProblem: (problem: Problem) => void;
}

/** Spec 024 SW-5, SW-6: the sell view, in place of the browsing view as search results are.
 * The conversation is in the page only: a reload brings the browsing view back. */
export function SellChat({ chat, onBack, onProblem }: SellChatProps) {
  const t = useTranslations();
  const { logRef, endRef } = useRevealNewest(chat.entries.length);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="type-h1">{t("sell_chat.heading")}</h1>
        <Button type="button" variant="quiet" size="inline" className="ms-auto min-h-11" onClick={onBack}>
          {t("find.back")}
        </Button>
      </div>
      <p className="text-ink-muted">{t("sell_chat.intro")}</p>
      {/* The log is a live region around the list, so its lines keep their list role. */}
      <div role="log" aria-label={t("sell_chat.log_label")}>
        <ol ref={logRef} className={cn("flex flex-col gap-4", CLEAR_OF_HEADER)}>
          {chat.entries.map((entry) => (
            <ChatLineItem key={entry.id} entry={entry} />
          ))}
        </ol>
      </div>
      <NextStep chat={chat} onProblem={onProblem} />
      <div ref={endRef} aria-hidden="true" className={CLEAR_OF_COMPOSER} />
    </div>
  );
}
