"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useFormats } from "@/i18n/format";
import { placeBid } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { BidPlacedOut, Problem } from "@/lib/api/types";

type Feedback =
  | { kind: "placed"; amount: number }
  | { kind: "problem"; problem: Problem }
  | { kind: "invalid-amount" };

interface BidFormProps {
  listingId: string;
  minimumBid: number;
  onBidPlaced: (placed: BidPlacedOut) => void;
}

/** B-6.a, B-6.b: the amount, pre-filled with the minimum bid until the user types, and one
 * button. What the user typed survives every refresh; a rejection that carries a new
 * minimum puts it in the input. */
export function BidForm({ listingId, minimumBid, onBidPlaced }: BidFormProps) {
  const t = useTranslations("auction");
  const formats = useFormats();
  const inputId = useId();
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const amount = typedAmount ?? String(minimumBid);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const bidAmount = Number(amount);
    if (amount === "" || !Number.isInteger(bidAmount) || bidAmount < minimumBid) {
      setFeedback({ kind: "invalid-amount" });
      return;
    }

    setPending(true);
    setFeedback(null);
    try {
      const placed = await placeBid(listingId, bidAmount);
      setTypedAmount(null);
      setFeedback({ kind: "placed", amount: placed.amount });
      onBidPlaced(placed);
    } catch (error) {
      const problem = problemOf(error);
      setFeedback({ kind: "problem", problem });
      if (problem.minimum_bid !== undefined) setTypedAmount(String(problem.minimum_bid));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="flex max-w-105 flex-col gap-2" onSubmit={onSubmit} noValidate>
      <Label htmlFor={inputId}>{t("amount_label")}</Label>
      <div className="flex gap-2">
        <Input
          id={inputId}
          className="number min-w-0 flex-1"
          dir="ltr"
          type="number"
          inputMode="numeric"
          min={minimumBid}
          step={1}
          required
          value={amount}
          onChange={(event) => setTypedAmount(event.target.value)}
          aria-describedby={`${inputId}-minimum`}
        />
        <Button type="submit" disabled={pending}>
          {pending ? t("submitting") : t("submit")}
        </Button>
      </div>
      <p id={`${inputId}-minimum`} className="type-body-sm text-ink-muted">
        {t.rich("minimum", { amount: formats.price(minimumBid), ...BIDI_TAGS })}
      </p>
      <div role="status" className="type-body-sm">
        {feedback?.kind === "placed" &&
          t.rich("bid_placed", { amount: formats.price(feedback.amount), ...BIDI_TAGS })}
      </div>
      {feedback?.kind === "invalid-amount" && (
        <Alert variant="destructive" className="type-body-sm block">
          {t.rich("minimum_error", { amount: formats.price(minimumBid), ...BIDI_TAGS })}
        </Alert>
      )}
      {feedback?.kind === "problem" && <ProblemMessage problem={feedback.problem} />}
    </form>
  );
}
