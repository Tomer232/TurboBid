"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import formStyles from "@/components/form/form.module.css";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { placeBid } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { BidPlacedOut, Problem } from "@/lib/api/types";
import styles from "./auction.module.css";

type Feedback = { kind: "placed"; amount: number } | { kind: "problem"; problem: Problem };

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
    setPending(true);
    setFeedback(null);
    try {
      const placed = await placeBid(listingId, Number(amount));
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
    <form className={styles.form} onSubmit={onSubmit}>
      <label htmlFor={inputId} className="type-label">
        {t("amount_label")}
      </label>
      <div className={styles.amountRow}>
        <input
          id={inputId}
          className={`${formStyles.input} ${styles.amount} number`}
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
        <button type="submit" className={formStyles.primaryButton} disabled={pending}>
          {pending ? t("submitting") : t("submit")}
        </button>
      </div>
      <p id={`${inputId}-minimum`} className={`${styles.muted} type-body-sm`}>
        {t.rich("minimum", { amount: formats.price(minimumBid), ...BIDI_TAGS })}
      </p>
      <div role="status" className="type-body-sm">
        {feedback?.kind === "placed" &&
          t.rich("bid_placed", { amount: formats.price(feedback.amount), ...BIDI_TAGS })}
      </div>
      {feedback?.kind === "problem" && <ProblemMessage problem={feedback.problem} />}
    </form>
  );
}
