"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState, type FocusEvent, type FormEvent, type MouseEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useFormats } from "@/i18n/format";
import { placeBid } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { BidPlacedOut, Problem } from "@/lib/api/types";
import { MAXIMUM_BID } from "@/lib/price-limits";
import { cn } from "@/lib/utils";
import { amountProblem, isUnknownOutcome, outcomeNotice } from "./bid-controls";
import type { BidRecovery } from "./bid-recovery";
import { useBidOutcomeCheck } from "./useBidOutcomeCheck";

type Feedback =
  /** `bidCount` is the count the bid made: once another bid moves it, "highest" is no longer true. */
  | { kind: "placed"; amount: number; bidCount: number }
  | { kind: "problem"; problem: Problem }
  | { kind: "below-minimum" }
  | { kind: "above-maximum" };

const OUTCOME_TEXT = {
  checking: "outcome_checking",
  unverified: "outcome_unverified",
  clear: "outcome_clear",
} as const;

// The Photo Finish price style, as the high bid shows it.
// U4.2c: the token style at every width; the largest allowed bid fits the dialog at 320px.
const CONFIRM_AMOUNT = "type-bid-confirm text-ink";

interface BidFormProps {
  listingId: string;
  minimumBid: number;
  bidCount: number;
  /** 056 Demo G: the bar's reason not to bid (closing, capped, leading). The typed amount stays. */
  blocked: boolean;
  /** 056 Demo G: the viewer's standing at the current count is still being read. Nothing is
   * sent meanwhile, but an open review stays open: the answer is usually "not leading". */
  awaitingStanding: boolean;
  /** 056 Demo B: the amount a visitor chose before signing in, to check and confirm again. */
  returnedAmount?: number | null;
  onBidPlaced: (placed: BidPlacedOut) => void;
  /** From `useLiveListing`: see bid-recovery.ts for how the form uses them. */
  recoverBid: () => Promise<BidRecovery>;
  canBidAfter: (recovery: BidRecovery) => boolean;
}

/** B-6.a, B-6.b: the amount, pre-filled with the minimum bid until the user types, and one
 * button. What the user typed survives every refresh; a rejection that carries a new
 * minimum puts it in the input. Spec 044: the amount is checked against the cap and confirmed
 * in a dialog before anything is sent, and focusing the field selects it so typing replaces it.
 * 056 Demo G: a minimum that rises past the amount being confirmed closes the dialog with a
 * one-tap review of the new minimum, and a request with an unknown outcome blocks the form
 * until fresh reads settle it. Nothing is ever sent without a fresh Confirm. */
export function BidForm({
  listingId,
  minimumBid,
  bidCount,
  blocked,
  awaitingStanding,
  returnedAmount = null,
  onBidPlaced,
  recoverBid,
  canBidAfter,
}: BidFormProps) {
  const t = useTranslations("auction");
  const formats = useFormats();
  const inputId = useId();
  const amountInput = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  // A second Confirm in the same frame, before React disables the button, sends nothing.
  const sending = useRef(false);
  // PF-1: Edit hands back a typed amount with the caret where the user left it, not selected.
  const keepCaretOnFocus = useRef(false);
  // A click that focuses the field ends in a mouseup that would clear the selection.
  const focusingByMouse = useRef(false);
  const [typedAmount, setTypedAmount] = useState<string | null>(
    returnedAmount === null ? null : String(returnedAmount),
  );
  const [showReturned, setShowReturned] = useState(returnedAmount !== null);
  const [confirming, setConfirming] = useState(false);
  // CF-6: frozen when the dialog opens; the poll may move the minimum meanwhile.
  const [confirmedAmount, setConfirmedAmount] = useState(0);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  // "Outbid · Next bid": the amount being confirmed or typed fell below a new minimum.
  const [outbid, setOutbid] = useState(false);
  const [seenMinimum, setSeenMinimum] = useState(minimumBid);
  const [seenReturned, setSeenReturned] = useState(returnedAmount);
  const outcome = useBidOutcomeCheck(recoverBid);
  const { notice, blocksBidding } = outcomeNotice(outcome.check, canBidAfter, bidCount);
  const mayBid = !blocked && !blocksBidding;
  const canSend = mayBid && !awaitingStanding;
  const amount = typedAmount ?? String(minimumBid);

  // The bid a visitor chose comes back after sign-in, once the form is already showing.
  if (returnedAmount !== seenReturned) {
    setSeenReturned(returnedAmount);
    if (returnedAmount !== null) {
      setTypedAmount(String(returnedAmount));
      setShowReturned(true);
      setConfirming(false);
    }
  }

  // A request in flight is left alone: its own bid may be what moved the minimum.
  if (minimumBid !== seenMinimum) {
    setSeenMinimum(minimumBid);
    const typed = typedAmount === null ? null : Number(typedAmount);
    const typedWentStale = typed !== null && typed >= seenMinimum && typed < minimumBid;
    const confirmedWentStale = confirming && !pending && confirmedAmount < minimumBid;
    if (confirmedWentStale) setConfirming(false);
    if (typedWentStale || confirmedWentStale) setOutbid(true);
  }

  // The auction closed, capped or made this viewer the leader while the dialog was open.
  if (confirming && !pending && !mayBid) setConfirming(false);

  /** One tap from "Outbid": the new minimum, in the dialog, still waiting for Confirm. */
  function reviewMinimum() {
    setOutbid(false);
    setShowReturned(false);
    setTypedAmount(String(minimumBid));
    setFeedback(null);
    setConfirmedAmount(minimumBid);
    setConfirming(true);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    setShowReturned(false);
    setOutbid(false);
    const problem = amountProblem(amount, minimumBid);
    if (problem !== null) {
      setFeedback({ kind: problem });
      return;
    }
    setFeedback(null);
    outcome.forget();
    setConfirmedAmount(Number(amount));
    setConfirming(true);
  }

  /** CF-3, CF-4: Edit, Escape and the overlay close the dialog and send nothing. */
  function edit() {
    if (pending) return;
    keepCaretOnFocus.current = typedAmount !== null;
    setConfirming(false);
  }

  async function confirmBid() {
    if (sending.current || !canSend) return;
    sending.current = true;
    setPending(true);
    try {
      const placed = await placeBid(listingId, confirmedAmount);
      setTypedAmount(null);
      setFeedback({ kind: "placed", amount: placed.amount, bidCount: placed.bid_count });
      onBidPlaced(placed);
    } catch (error) {
      const problem = problemOf(error);
      if (isUnknownOutcome(problem)) {
        // The bid may have been accepted: drop the confirmed amount and read before anything else.
        setFeedback(null);
        setConfirmedAmount(0);
        outcome.verify();
      } else {
        setFeedback({ kind: "problem", problem });
        if (problem.minimum_bid !== undefined) setTypedAmount(String(problem.minimum_bid));
      }
    } finally {
      sending.current = false;
      setPending(false);
      setConfirming(false);
    }
  }

  function selectOnFocus(event: FocusEvent<HTMLInputElement>) {
    if (keepCaretOnFocus.current) keepCaretOnFocus.current = false;
    else event.currentTarget.select();
  }

  function noteFocusingClick(event: MouseEvent<HTMLInputElement>) {
    focusingByMouse.current = document.activeElement !== event.currentTarget;
  }

  function keepSelectionAfterClick(event: MouseEvent<HTMLInputElement>) {
    if (!focusingByMouse.current) return;
    focusingByMouse.current = false;
    event.preventDefault();
  }

  return (
    <form className="flex max-w-105 flex-col gap-2" onSubmit={onSubmit} noValidate>
      {showReturned && returnedAmount !== null && (
        <p role="status" className="type-body-sm" data-testid="returned-bid">
          {returnedAmount < minimumBid
            ? t.rich("return_minimum_changed", {
                amount: formats.price(returnedAmount),
                minimum: formats.price(minimumBid),
                ...BIDI_TAGS,
              })
            : t("return_review")}
        </p>
      )}
      <Label htmlFor={inputId}>{t("amount_label")}</Label>
      <div className="flex gap-2">
        <Input
          ref={amountInput}
          id={inputId}
          className="number min-w-0 flex-1"
          dir="ltr"
          type="number"
          inputMode="numeric"
          min={minimumBid}
          step={1}
          required
          value={amount}
          onChange={(event) => {
            setTypedAmount(event.target.value);
            setOutbid(false);
          }}
          onFocus={selectOnFocus}
          onMouseDown={noteFocusingClick}
          onMouseUp={keepSelectionAfterClick}
          aria-describedby={`${inputId}-minimum`}
        />
        <Button type="submit" disabled={!canSend}>
          {t("submit")}
        </Button>
      </div>
      <p id={`${inputId}-minimum`} className="type-body-sm text-ink-muted">
        {t.rich("minimum", { amount: formats.price(minimumBid), ...BIDI_TAGS })}
      </p>
      <div role="status" className="type-body-sm">
        {feedback?.kind === "placed" && (
          // Once another bid moves the count, "highest" is no longer true: the words stay only
          // to keep their place, hidden from sight and screen readers, so the history under
          // them does not jump.
          <span
            className={cn(bidCount > feedback.bidCount && "invisible")}
            aria-hidden={bidCount > feedback.bidCount || undefined}
            data-testid="bid-placed"
          >
            {t.rich("bid_placed", { amount: formats.price(feedback.amount), ...BIDI_TAGS })}
          </span>
        )}
        {notice !== null && <span data-testid="bid-outcome">{t(OUTCOME_TEXT[notice])}</span>}
      </div>
      {notice === "unverified" && (
        <Button type="button" variant="secondary" className="self-start" onClick={outcome.verify}>
          {t("check_again")}
        </Button>
      )}
      {outbid && mayBid && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="bid-outbid">
          <p className="type-body-sm font-medium">
            {t.rich("outbid_next", { amount: formats.price(minimumBid), ...BIDI_TAGS })}
          </p>
          <Button type="button" variant="secondary" onClick={reviewMinimum}>
            {t("review_minimum")}
          </Button>
        </div>
      )}
      {feedback?.kind === "below-minimum" && (
        <Alert variant="destructive" className="type-body-sm block">
          {t.rich("minimum_error", { amount: formats.price(minimumBid), ...BIDI_TAGS })}
        </Alert>
      )}
      {feedback?.kind === "above-maximum" && (
        <Alert variant="destructive" className="type-body-sm block">
          {t.rich("maximum_error", { amount: formats.price(MAXIMUM_BID), ...BIDI_TAGS })}
        </Alert>
      )}
      {feedback?.kind === "problem" && <ProblemMessage problem={feedback.problem} />}
      <Dialog open={confirming} onOpenChange={(open) => !open && edit()}>
        <DialogContent
          aria-busy={pending}
          // CF-4: an accidental Enter lands on Edit, never on Confirm.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            editButton.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            amountInput.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("confirm_title")}</DialogTitle>
            <DialogDescription className={CONFIRM_AMOUNT}>
              <Ltr>{formats.price(confirmedAmount)}</Ltr>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button ref={editButton} type="button" variant="secondary" disabled={pending} onClick={edit}>
              {t("edit")}
            </Button>
            <Button type="button" disabled={pending || !canSend} onClick={() => void confirmBid()}>
              {pending ? t("submitting") : t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
