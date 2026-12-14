"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { ReturnLink } from "@/components/auth/ReturnLink";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useFormats } from "@/i18n/format";
import { MAXIMUM_BID } from "@/lib/price-limits";
import { amountProblem } from "./bid-controls";

interface GuestBidAmountProps {
  listingId: string;
  minimumBid: number;
  onCancel: () => void;
}

/** 056 Demo G (B3): a visitor's own amount, kept through sign-in instead of the minimum.
 * The field starts at the minimum and follows it until the visitor types; a typed amount is
 * never raised, and a minimum that passes it says so. Only a whole amount from the minimum to
 * the cap is kept. Nothing here reads the account or sends a bid: after sign-in the bar
 * checks the car again and the amount waits for an explicit Confirm. */
export function GuestBidAmount({ listingId, minimumBid, onCancel }: GuestBidAmountProps) {
  const t = useTranslations("auction");
  const locale = useLocale();
  const formats = useFormats();
  const inputId = useId();
  const amountInput = useRef<HTMLInputElement>(null);
  const signInLink = useRef<HTMLAnchorElement>(null);
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  // The problem shows once the visitor tries to go on, or once a new minimum passes their amount.
  const [showProblem, setShowProblem] = useState(false);
  const [seenMinimum, setSeenMinimum] = useState(minimumBid);
  const amount = typedAmount ?? String(minimumBid);
  const problem = amountProblem(amount, minimumBid);

  if (minimumBid !== seenMinimum) {
    setSeenMinimum(minimumBid);
    if (typedAmount !== null) setShowProblem(true);
  }

  /** An amount that cannot be bid stays here: nothing is kept and the sign-in page does not open. */
  function holdInvalidAmount(event: MouseEvent<HTMLDivElement>) {
    if (problem === null) return;
    event.preventDefault();
    event.stopPropagation();
    setShowProblem(true);
    amountInput.current?.focus();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (problem === null) signInLink.current?.click();
    else setShowProblem(true);
  }

  const intent = { action: "bid", locale, listing_id: listingId, amount: Number(amount) } as const;
  return (
    <form className="flex max-w-105 flex-col gap-2" onSubmit={onSubmit} noValidate data-testid="guest-bid-amount">
      <Label htmlFor={inputId}>{t("amount_label")}</Label>
      <Input
        ref={amountInput}
        id={inputId}
        className="number"
        dir="ltr"
        type="number"
        inputMode="numeric"
        min={minimumBid}
        max={MAXIMUM_BID}
        step={1}
        required
        autoFocus
        value={amount}
        onChange={(event) => setTypedAmount(event.target.value)}
        aria-invalid={showProblem && problem !== null}
        aria-describedby={`${inputId}-minimum ${inputId}-note`}
      />
      <p id={`${inputId}-minimum`} className="type-body-sm text-ink-muted">
        {t.rich("minimum", { amount: formats.price(minimumBid), ...BIDI_TAGS })}
      </p>
      <p id={`${inputId}-note`} className="type-body-sm text-ink-muted">
        {t("guest_amount_note")}
      </p>
      {showProblem && problem === "below-minimum" && (
        <Alert variant="destructive" className="type-body-sm block">
          {t.rich("minimum_error", { amount: formats.price(minimumBid), ...BIDI_TAGS })}
        </Alert>
      )}
      {showProblem && problem === "above-maximum" && (
        <Alert variant="destructive" className="type-body-sm block">
          {t.rich("maximum_error", { amount: formats.price(MAXIMUM_BID), ...BIDI_TAGS })}
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {/* Capture runs before the link's own click, so an invalid amount never reaches it. */}
        <div onClickCapture={holdInvalidAmount}>
          <Button asChild>
            <ReturnLink ref={signInLink} intent={intent} next={`/listings/${listingId}`}>
              {problem === null
                ? t.rich("sign_in_to_bid_amount", { amount: formats.price(Number(amount)), ...BIDI_TAGS })
                : t("sign_in_to_bid")}
            </ReturnLink>
          </Button>
        </div>
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t("cancel_amount")}
        </Button>
      </div>
    </form>
  );
}
