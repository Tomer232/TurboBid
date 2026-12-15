"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { ReturnLink } from "@/components/auth/ReturnLink";
import { CoverPhoto } from "@/components/card/CoverPhoto";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { BuyerListingName } from "@/components/listing/BuyerListingName";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useFormats } from "@/i18n/format";
import type { ListingDetailOut } from "@/lib/api/types";
import { MAXIMUM_BID } from "@/lib/price-limits";
import { amountProblem } from "../bid-controls";
import { acceptsBids, type ChatBid, type Correction } from "./chat-bid-state";
import type { ChatBidControls } from "./useChatBid";

// The confirmation's photo, as the compact card shows it.
const PHOTO = "relative grid h-18 w-24 flex-none place-items-center overflow-hidden rounded-photo bg-surface-3 text-center text-ink-muted";

/** The car the bid is for: photo, name and year, as the confirmation fixes them. */
function BidCar({ listing }: { listing: ListingDetailOut }) {
  const year = "year" in listing.car ? listing.car.year : null;
  return (
    <div className="flex items-center gap-3" data-testid="chat-bid-car">
      <div className={PHOTO}>
        <CoverPhoto path={listing.photos[0]?.url} sizes="96px" className="object-cover" fallbackClassName="type-label" />
      </div>
      <p className="flex min-w-0 flex-col">
        <span className="font-medium">
          <BuyerListingName listing={listing} />
        </span>
        {year !== null && (
          <span className="type-data text-ink-muted">
            <Ltr>{year}</Ltr>
          </span>
        )}
      </p>
    </div>
  );
}

function AuctionFacts({ listing }: { listing: ListingDetailOut }) {
  const text = useTranslations("chat_bid");
  const formats = useFormats();
  const key = listing.current_price === null ? "facts_starting_price" : "facts_high_bid";
  const price = formats.price(listing.current_price ?? listing.starting_price);
  return <p className="type-body-sm text-ink-muted">{text.rich(key, { price, minimum: formats.price(listing.minimum_bid), ...BIDI_TAGS })}</p>;
}

function CorrectionText({ correction, listing, draft }: { correction: Correction; listing: ListingDetailOut; draft: number | null }) {
  const t = useTranslations("auction");
  const text = useTranslations("chat_bid");
  const formats = useFormats();
  const minimum = formats.price(listing.minimum_bid);
  switch (correction) {
    case "unclear":
      return text("unclear");
    case "below_minimum":
      return t.rich("minimum_error", { amount: minimum, ...BIDI_TAGS });
    case "above_maximum":
      return t.rich("maximum_error", { amount: formats.price(MAXIMUM_BID), ...BIDI_TAGS });
    case "minimum_rose":
      return text.rich("minimum_rose", { minimum, amount: formats.price(draft ?? 0), ...BIDI_TAGS });
    case "outcome_clear":
      return t("outcome_clear");
  }
}

/** "How much?": the question with the price and the server's minimum, any correction, and a
 * field for the amount. A typed chat reply answers it as well. */
function AskAmount({ state, bid }: { state: Extract<ChatBid, { phase: "asking" }>; bid: ChatBidControls }) {
  const t = useTranslations("auction");
  const text = useTranslations("chat_bid");
  const inputId = useId();
  const [typed, setTyped] = useState(state.draft === null ? "" : String(state.draft));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    bid.submitAmount(typed);
  }

  return (
    <form className="flex max-w-105 flex-col gap-2" onSubmit={onSubmit} noValidate data-testid="chat-bid-ask">
      <BidCar listing={state.listing} />
      <p className="font-medium">{text("ask_amount")}</p>
      <AuctionFacts listing={state.listing} />
      {state.correction !== null && (
        <Alert variant="destructive" className="type-body-sm block" data-testid="chat-bid-correction">
          <CorrectionText correction={state.correction} listing={state.listing} draft={state.draft} />
        </Alert>
      )}
      <Label htmlFor={inputId}>{t("amount_label")}</Label>
      <div className="flex gap-2">
        <Input
          id={inputId}
          className="number min-w-0 flex-1"
          dir="ltr"
          inputMode="numeric"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoFocus={state.draft !== null}
        />
        <Button type="submit">{t("submit")}</Button>
        <Button type="button" variant="secondary" onClick={bid.cancel}>
          {text("cancel")}
        </Button>
      </div>
    </form>
  );
}

/** B-14: the exact bid, inline, waiting for the buyer's own click on Confirm. */
function ConfirmBid({ state, bid }: { state: Extract<ChatBid, { phase: "confirming" | "sending" }>; bid: ChatBidControls }) {
  const t = useTranslations("auction");
  const text = useTranslations("chat_bid");
  const formats = useFormats();
  const pending = state.phase === "sending";
  return (
    <section className="flex max-w-105 flex-col gap-2" aria-busy={pending} data-testid="chat-bid-confirm">
      <p className="font-medium">{text("confirm_heading")}</p>
      <BidCar listing={state.listing} />
      <p className="type-bid-confirm text-ink" data-testid="chat-bid-amount">
        <Ltr>{formats.price(state.amount)}</Ltr>
      </p>
      {state.phase === "confirming" && state.priceMoved && (
        <p role="status" className="type-body-sm">
          {text.rich("price_moved", { minimum: formats.price(state.listing.minimum_bid), ...BIDI_TAGS })}
        </p>
      )}
      <p className="type-body-sm text-ink-muted">{text("nothing_sent")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={pending} onClick={bid.confirm}>
          {pending ? t("submitting") : t("confirm")}
        </Button>
        <Button type="button" variant="secondary" disabled={pending} onClick={bid.edit}>
          {t("edit")}
        </Button>
        <Button type="button" variant="secondary" disabled={pending} onClick={bid.cancel}>
          {text("cancel")}
        </Button>
      </div>
    </section>
  );
}

function Placed({ state }: { state: Extract<ChatBid, { phase: "placed" }> }) {
  const t = useTranslations("auction");
  const formats = useFormats();
  // Leadership is claimed only at the bid count the server's answer described.
  if (!acceptsBids(state.listing) || state.listing.bid_count !== state.bidCount) return null;
  return (
    <p role="status" className="type-body-sm" data-testid="chat-bid-placed">
      {state.amount === null
        ? t("standing_leading")
        : t.rich("bid_placed", { amount: formats.price(state.amount), ...BIDI_TAGS })}
    </p>
  );
}

/** A guest goes to the sign-in page through the existing kept action (056 Demo B): a valid
 * amount is kept on the server and comes back to the car's page, to the conversation alone
 * (never the page's own bid bar), where it is read again and confirmed again. Any other
 * amount is not kept; the guest signs in and asks again. */
function GuestSignIn({ state }: { state: Extract<ChatBid, { phase: "stopped" }> }) {
  const t = useTranslations("auction");
  const locale = useLocale() as "he" | "en";
  const formats = useFormats();
  const listingId = state.target.listingId;
  const minimum = state.listing?.minimum_bid ?? null;
  const kept =
    state.amount !== null && minimum !== null && amountProblem(String(state.amount), minimum) === null ? state.amount : null;
  const intent = kept === null ? null : ({ action: "bid", locale, listing_id: listingId, amount: kept } as const);
  return (
    <Button asChild className="self-start">
      <ReturnLink intent={intent} next={`/listings/${listingId}`} origin="chat">
        {kept === null
          ? t("sign_in_to_bid")
          : t.rich("sign_in_to_bid_amount", { amount: formats.price(kept), ...BIDI_TAGS })}
      </ReturnLink>
    </Button>
  );
}

function Stopped({ state, bid }: { state: Extract<ChatBid, { phase: "stopped" }>; bid: ChatBidControls }) {
  const t = useTranslations("auction");
  const text = useTranslations("chat_bid");
  const formats = useFormats();
  const say = (message: ReactNode) => (
    <p role="status" className="type-body-sm" data-testid="chat-bid-stopped">
      {message}
    </p>
  );
  switch (state.reason) {
    case "sign_in":
      return (
        <div className="flex flex-col gap-2">
          {say(text("sign_in"))}
          <GuestSignIn state={state} />
        </div>
      );
    case "own_listing":
      return say(t("your_listing"));
    case "closed":
      return say(text("closed"));
    case "capped":
      return say(t.rich("bidding_capped", { amount: formats.price(MAXIMUM_BID), ...BIDI_TAGS }));
    case "leading":
      return say(t("standing_leading"));
    case "missing":
      return say(t("return_missing"));
    case "read_failed":
      return (
        <div className="flex flex-col gap-2">
          {say(t("return_check_failed"))}
          <Button type="button" variant="secondary" className="self-start" onClick={bid.retryRead}>
            {text("retry")}
          </Button>
        </div>
      );
    case "rejected":
      return state.problem === null ? null : <ProblemMessage problem={state.problem} />;
  }
}

/** 065J: the bid in progress, inline in the conversation. */
export function ChatBidTurn({ bid }: { bid: ChatBidControls }) {
  const t = useTranslations("auction");
  const authText = useTranslations("auth");
  const text = useTranslations("chat_bid");
  const { state } = bid;
  switch (state.phase) {
    case "idle":
      return null;
    case "reading":
      return <p role="status" className="type-body-sm">{text("reading")}</p>;
    case "asking":
      // A new correction or draft starts the field again from what the buyer last chose.
      return <AskAmount key={`${state.correction}:${state.draft}`} state={state} bid={bid} />;
    case "confirming":
    case "sending":
      return <ConfirmBid state={state} bid={bid} />;
    case "checking":
      return <p role="status" className="type-body-sm" data-testid="chat-bid-outcome">{t("outcome_checking")}</p>;
    case "unverified":
      return (
        <div className="flex flex-col gap-2">
          <p role="status" className="type-body-sm" data-testid="chat-bid-outcome">{t("outcome_unverified")}</p>
          <Button type="button" variant="secondary" className="self-start" onClick={bid.checkAgain}>
            {t("check_again")}
          </Button>
        </div>
      );
    case "placed":
      return <Placed state={state} />;
    case "stopped":
      return <Stopped state={state} bid={bid} />;
    case "ended":
      if (state.reason === "return_expired") return <p role="status" className="type-body-sm">{authText("return_expired")}</p>;
      return <p role="status" className="type-body-sm">{text(state.reason === "cancelled" ? "cancelled" : "dropped")}</p>;
  }
}
