"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ReturnLink } from "@/components/auth/ReturnLink";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { useSession } from "@/components/session/SessionProvider";
import { useReturnedIntent } from "@/components/session/useReturnedIntent";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { BidOut, BidPlacedOut, ListingDetailOut } from "@/lib/api/types";
import { MAXIMUM_BID } from "@/lib/price-limits";
import { isLastHour, timeLeft } from "@/lib/time-left";
import { cn } from "@/lib/utils";
import { AuctionOutcome } from "./AuctionOutcome";
import { bidBlock, type BidBlock } from "./bid-controls";
import type { BidStanding } from "./bid-standing";
import { BidForm } from "./BidForm";
import { GuestBidAmount } from "./GuestBidAmount";
import { BidHistory } from "./BidHistory";
import type { PricePulse } from "./live-listing-state";
import { useLiveListing, type LiveListing } from "./useLiveListing";

const PANEL_ID = "bid-panel";
const RETURN_NOTICE_ID = "bid-return-notice";

// Stability NFR: the figure sits over an invisible copy of the highest bid the cap allows
// (`data-widest`), so its box is already as wide as any bid can make it and the figures beside
// it never move as bids arrive. A wider real price, such as a long starting price, still shows
// in full and widens the box.
const HIGH_BID =
  "grid font-mono text-[38px] leading-11 font-medium tracking-[-0.04em] text-ink max-md:text-[32px] after:invisible after:content-[attr(data-widest)] after:[grid-area:1/1]";

// RV-7: the time left and the number of bids, a size under the high bid. Hebrew time left
// ("29 ימים ו-23 שעות") needs a size down to stay on one line on the narrowest phones.
const SECONDARY_FIGURE = "type-data text-[24px] leading-11 whitespace-nowrap max-[360px]:text-[20px]";

const PLACE_BID = "min-h-14 px-6 text-[18px] no-underline hover:text-surface-0 md:min-w-[230px]";

/** RV-7: one figure in its own column, its label above it, a hairline between columns. Each
 * column grows by its share and never shrinks below its figure: a column that does not fit
 * beside the others moves to the next row instead of squeezing its figure into theirs. */
function Stat({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col justify-center gap-0.5 border-s border-line px-7 first:border-s-0 first:ps-0 max-md:px-4", className)}>
      <dt className="type-label text-ink-muted uppercase">{label}</dt>
      {children}
    </div>
  );
}

/** 056 Demo B: why a bid kept through sign-in did not open for review. */
type ReturnNotice = "return_expired" | "return_closed" | "return_missing" | "return_check_failed";

/** The car as the returned bid's check found it, or could not find it: until a fresh check
 * says otherwise, this page's copy of the car must not take a bid. An expired return checked
 * nothing, so it blocks nothing. */
function blocksStaleBid(notice: ReturnNotice | null, checking: boolean): boolean {
  return checking || (notice !== null && notice !== "return_expired");
}

/** Closed, or past its deadline by the server's clock with the close still to come. */
function hasClosed(listing: ListingDetailOut): boolean {
  if (listing.status !== "live") return true;
  return listing.ends_at !== null && Date.parse(listing.server_time) >= Date.parse(listing.ends_at);
}

/** What the panel under the bar holds: the bid form with the history, or the history alone. */
type Panel = "bid" | "history" | null;

interface PlaceBidProps {
  listing: ListingDetailOut;
  block: BidBlock | null;
  /** 056 Demo B: a returned bid's check is running, failed or found the car gone or closed. */
  awaitingCheck: boolean;
  /** 056 Demo G: the viewer's standing at the current count is not known yet. */
  awaitingStanding: boolean;
  /** The notice that says why, once there is one. */
  noticeId: string | undefined;
  expanded: boolean;
  onToggle: () => void;
  /** Where focus goes back when a visitor cancels their own amount. */
  chooseAmountRef: RefObject<HTMLButtonElement | null>;
}

/** CP-8, B-6.a: "Place bid" for a signed-in buyer; a way back here for a visitor; nothing to
 * bid with for the seller. 056 Demo B: the visitor's way back keeps the bid it saw (the minimum)
 * and reopens it here for review after sign-in; "Choose amount" opens the panel to keep another
 * amount instead. 056 Demo G: disabled while the bar says why, and while the returned bid's
 * check has not found the car still taking bids, and until the viewer's own bids say they do
 * not already lead. */
function PlaceBid({
  listing,
  block,
  awaitingCheck,
  awaitingStanding,
  noticeId,
  expanded,
  onToggle,
  chooseAmountRef,
}: PlaceBidProps) {
  const t = useTranslations("auction");
  const locale = useLocale();
  const { user } = useSession();
  if (user === undefined) return null;
  if (user === null) {
    // No bid could follow the sign-in: the auction is closing or no valid amount remains.
    if (block !== null) return null;
    const intent = { action: "bid", locale, listing_id: listing.id, amount: listing.minimum_bid } as const;
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button asChild className={PLACE_BID}>
          <ReturnLink intent={intent} next={`/listings/${listing.id}`}>
            {t("sign_in_to_bid")}
          </ReturnLink>
        </Button>
        <Button
          ref={chooseAmountRef}
          type="button"
          variant="quiet"
          className="min-h-11"
          aria-expanded={expanded}
          aria-controls={PANEL_ID}
          onClick={onToggle}
        >
          {t("choose_amount")}
        </Button>
      </div>
    );
  }
  if (user.id === listing.seller.id) return <p className="text-ink-muted">{t("your_listing")}</p>;
  return (
    <Button
      type="button"
      className={PLACE_BID}
      disabled={block !== null || awaitingCheck || awaitingStanding}
      aria-busy={awaitingStanding}
      aria-expanded={expanded}
      aria-controls={PANEL_ID}
      aria-describedby={noticeId}
      onClick={onToggle}
    >
      {t("place_bid")}
    </Button>
  );
}

/** 056 Demo G: each newly accepted price grows to about 106% and back in green over
 * `PULSE_MS`, by transform only; reduced motion keeps a still green for the same time. A new
 * price during a pulse starts it again from the new figure, green throughout. */
function PulsingPrice({ pulse, children }: { pulse: PricePulse | null; children: ReactNode }) {
  return (
    <span
      key={pulse?.key ?? "steady"}
      className={cn("[grid-area:1/1] justify-self-start origin-center", pulse && "animate-price-pulse motion-reduce:text-verified")}
      data-pulse={pulse === null ? undefined : pulse.key}
    >
      {children}
    </span>
  );
}

/** The latest accepted price for a screen reader, kept after the pulse ends so that it is
 * read out in full. */
function useAnnouncedPrice(pulse: PricePulse | null): PricePulse | null {
  const [announced, setAnnounced] = useState<PricePulse | null>(null);
  if (pulse !== null && pulse.key !== announced?.key) setAnnounced(pulse);
  return announced;
}

interface AuctionNoticesProps {
  live: LiveListing;
  block: BidBlock | null;
  standing: BidStanding | null;
  /** The viewer's standing at the current count is still being read. */
  awaitingStanding: boolean;
}

type StandingLine = "leading" | "outbid";

/** The standing line to hold in place while a new bid waits for the viewer's own read: the
 * line shown before is no longer known to be true, and the next one usually takes the same
 * place. Without it the panel under the notices jumps up and back down each time the viewer
 * is outbid. */
function useHeldStandingLine(shown: StandingLine | null, awaitingStanding: boolean): StandingLine | null {
  const [shownWhenSettled, setShownWhenSettled] = useState(shown);
  if (!awaitingStanding && shownWhenSettled !== shown) setShownWhenSettled(shown);
  return awaitingStanding ? shownWhenSettled : null;
}

/** 056 Demo G: the viewer's verified standing, why bidding is off, and whether the figures
 * are live, in words, never colour or motion alone. Polite, so nothing steals focus. */
function AuctionNotices({ live, block, standing, awaitingStanding }: AuctionNoticesProps) {
  const t = useTranslations("auction");
  const formats = useFormats();
  const standingText = (line: StandingLine) =>
    line === "leading"
      ? t("standing_leading")
      : t.rich("outbid_next", { amount: formats.price(live.listing.minimum_bid), ...BIDI_TAGS });
  let shown: StandingLine | null = null;
  if (standing === "leading" && block !== "closing") shown = "leading";
  if (standing === "outbid" && block === null) shown = "outbid";
  const held = useHeldStandingLine(shown, awaitingStanding);
  const lines: ReactNode[] = [];
  if (block === "closing") lines.push(t("bidding_closing"));
  if (block === "capped") lines.push(t.rich("bidding_capped", { amount: formats.price(MAXIMUM_BID), ...BIDI_TAGS }));
  if (shown !== null) lines.push(standingText(shown));
  // The same words keep the line's exact height, Hebrew line box included; hidden from sight
  // and from screen readers, they claim nothing and announce nothing.
  if (held !== null && block !== "closing") {
    lines.push(
      <span className="invisible" aria-hidden="true" data-testid="standing-placeholder">
        {standingText(held)}
      </span>,
    );
  }
  if (live.stale) lines.push(t("live_stale"));
  else if (live.connection === "reconnecting") lines.push(t("live_reconnecting"));
  return (
    // In Hebrew a mono amount makes its line 1px taller (Plex Mono beside Heebo), so Outbid
    // would nudge the panel when it replaces the leading line; a tight line height on the
    // amount keeps every line at the text's own height.
    <div
      aria-live="polite"
      className="type-body-sm flex flex-col gap-1 empty:hidden [&_.number]:leading-none"
      data-testid="auction-notices"
    >
      {lines.map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </div>
  );
}

interface PriceBarProps {
  initialListing: ListingDetailOut;
  initialBids: BidOut[];
}

/** CP-7, CP-8, B-6, B-7, RV-7: the high bid, time left and number of bids, each in its own
 * column, and the reserve state in one row, kept current while the auction runs, with "Place bid" at its end. The bid form and the
 * history open in a panel under the bar; the number of bids opens the history alone, for
 * every visitor and after the auction closed too. */
export function PriceBar({ initialListing, initialBids }: PriceBarProps) {
  const t = useTranslations("auction");
  const authText = useTranslations("auth");
  const formats = useFormats();
  const live = useLiveListing(initialListing, initialBids);
  const { listing, bids, nowMs, hasEnded, refresh, readFresh, applyBid, pulse, standing, standingSettled } = live;
  const announced = useAnnouncedPrice(pulse);
  const { user } = useSession();
  const [panel, setPanel] = useState<Panel>(null);
  // 056 Demo B: the bid a visitor chose before signing in, back for review, never placed.
  const [returnedBid, setReturnedBid] = useState<number | null>(null);
  const [returnNotice, setReturnNotice] = useState<ReturnNotice | null>(null);
  const [uncheckedBid, setUncheckedBid] = useState<{ amount: number; ownerId: string } | null>(null);
  const [checkingReturn, setCheckingReturn] = useState(false);
  // Each check of the car for a returned bid; a later one, or the owner leaving, outdates it.
  const returnCheck = useRef(0);
  const chooseAmount = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // 061E: an opened bid form or history comes into view clear of the floating question bar,
  // whose height the page keeps as scroll padding.
  useEffect(() => {
    if (panel !== null) panelRef.current?.scrollIntoView({ block: "nearest" });
  }, [panel]);
  const isLive = listing.status === "live";
  const left = isLive && listing.ends_at ? timeLeft(listing.ends_at, nowMs) : null;
  const block = isLive ? bidBlock(hasEnded, listing.minimum_bid, standing) : null;
  const awaitingCheck = blocksStaleBid(returnNotice, checkingReturn);
  const awaitingStanding = isLive && !standingSettled;
  // Kept mounted while the panel is closed, so a typed amount and an unsettled bid survive.
  const canHoldBidForm = isLive && user !== undefined && user !== null && user.id !== listing.seller.id;
  const choosingGuestAmount = isLive && user === null && block === null && panel === "bid";

  /** The page may be an old copy: the bid opens for review only once the car, as it is now,
   * still takes bids from this account. The amount stays as chosen, even below a new minimum. */
  async function reviewReturnedBid(amount: number, ownerId: string) {
    const check = ++returnCheck.current;
    // A failed check's notice and its Check again stay up meanwhile, so focus stays on it.
    setCheckingReturn(true);
    setPanel((open) => (open === "bid" ? null : open));
    const refreshed = await readFresh();
    if (check !== returnCheck.current) return;
    setCheckingReturn(false);
    setReturnNotice(null);
    setUncheckedBid(null);
    if (refreshed.kind === "failed") {
      setUncheckedBid({ amount, ownerId });
      setReturnNotice("return_check_failed");
    } else if (refreshed.kind === "missing") {
      setReturnNotice("return_missing");
    } else if (refreshed.listing.seller.id === ownerId) {
      // A seller never bids on their own car; the bar already says it is theirs.
    } else if (hasClosed(refreshed.listing)) {
      setReturnNotice("return_closed");
    } else {
      setReturnedBid(amount);
      setPanel("bid");
    }
  }

  useReturnedIntent("bid", `/listings/${listing.id}`, {
    onReturned(redeemed, ownerId) {
      if (redeemed.kind === "expired") setReturnNotice("return_expired");
      else if (redeemed.intent.amount !== null) void reviewReturnedBid(redeemed.intent.amount, ownerId);
    },
    onOwnerLeft() {
      returnCheck.current += 1;
      setReturnedBid(null);
      setUncheckedBid(null);
      setReturnNotice(null);
      setCheckingReturn(false);
      setPanel((open) => (open === "bid" ? null : open));
    },
  });

  function toggle(wanted: Panel) {
    setPanel((open) => (open === wanted ? null : wanted));
  }

  function cancelGuestAmount() {
    setPanel(null);
    chooseAmount.current?.focus();
  }

  function onBidPlaced(placed: BidPlacedOut) {
    applyBid(placed);
    void refresh();
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="auction-heading">
      <h2 id="auction-heading" className="sr-only">
        {t("heading")}
      </h2>
      {/* CP-7, RV-7: the figures across the bar's width, "Place bid" at the inline end. */}
      <Card className="flex-row flex-wrap items-center gap-x-6 gap-y-4 border-ink px-6 py-4 max-md:px-4">
        <dl className="flex min-w-0 flex-[1_1_auto] flex-wrap gap-y-3">
          <Stat label={listing.current_price === null ? t("starting_price") : t("high_bid")} className="flex-[1.15_1_auto]">
            <dd className={HIGH_BID} data-widest={formats.price(MAXIMUM_BID)} data-testid="current-price">
              <PulsingPrice pulse={pulse}>
                <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
              </PulsingPrice>
            </dd>
          </Stat>
          {left && (
            <Stat label={t("time_left")} className="flex-[1.15_1_auto]">
              <dd className={cn(SECONDARY_FIGURE, isLastHour(left) && "text-brand")} data-testid="time-left">
                <TimeLeftText left={left} />
              </dd>
            </Stat>
          )}
          <Stat label={t("bids")} className="flex-[0.6_1_auto]">
            <dd className={SECONDARY_FIGURE}>
              <Button
                type="button"
                variant="quiet"
                size="inline"
                className="min-h-11 underline-offset-5"
                aria-expanded={panel === "history"}
                aria-controls={PANEL_ID}
                onClick={() => toggle("history")}
                data-testid="bid-count"
              >
                <Ltr>{formats.number(listing.bid_count)}</Ltr>
                <span className="sr-only"> {t("history_heading")}</span>
              </Button>
            </dd>
          </Stat>
        </dl>
        {listing.has_reserve && (
          <Badge asChild variant={listing.reserve_met ? "verified" : "flag"} className="py-0.5">
            <p>{listing.reserve_met ? t("reserve_met") : t("reserve_not_met")}</p>
          </Badge>
        )}
        <div className="ms-auto">
          {isLive ? (
            <PlaceBid
              listing={listing}
              block={block}
              awaitingCheck={awaitingCheck}
              awaitingStanding={awaitingStanding}
              noticeId={awaitingCheck && returnNotice !== null ? RETURN_NOTICE_ID : undefined}
              expanded={panel === "bid"}
              onToggle={() => toggle("bid")}
              chooseAmountRef={chooseAmount}
            />
          ) : (
            <AuctionOutcome listing={listing} />
          )}
        </div>
      </Card>
      <p className="sr-only" aria-live="polite" data-testid="price-announcement">
        {announced !== null && t("price_announcement", { amount: formats.price(announced.price) })}
      </p>
      {isLive && <AuctionNotices live={live} block={block} standing={standing} awaitingStanding={awaitingStanding} />}
      {returnNotice && (
        <div
          id={RETURN_NOTICE_ID}
          role="status"
          className="type-body-sm flex flex-wrap items-center gap-3 text-ink-muted"
          data-testid="bid-return-notice"
        >
          <p>{returnNotice === "return_expired" ? authText("return_expired") : t(returnNotice)}</p>
          {uncheckedBid && (
            <Button type="button" variant="secondary" onClick={() => void reviewReturnedBid(uncheckedBid.amount, uncheckedBid.ownerId)}>
              {t("check_again")}
            </Button>
          )}
        </div>
      )}
      {/* CP-8: the bid form and the history, under the bar. */}
      <Card ref={panelRef} id={PANEL_ID} className="gap-6 border-ink px-6 py-4 max-md:px-4" hidden={panel === null}>
        {canHoldBidForm && (
          <div hidden={panel !== "bid"}>
            {/* A new account starts a new form: no amount or unsettled bid carries across. */}
            <BidForm
              key={user?.id}
              listingId={listing.id}
              minimumBid={listing.minimum_bid}
              bidCount={listing.bid_count}
              blocked={block !== null || awaitingCheck}
              awaitingStanding={awaitingStanding}
              returnedAmount={returnedBid}
              onBidPlaced={onBidPlaced}
              recoverBid={live.recoverBid}
              canBidAfter={live.canBidAfter}
            />
          </div>
        )}
        {/* Mounted only while open: Cancel or closing the panel forgets the visitor's amount. */}
        {choosingGuestAmount && (
          <GuestBidAmount listingId={listing.id} minimumBid={listing.minimum_bid} onCancel={cancelGuestAmount} />
        )}
        <BidHistory bids={bids} />
      </Card>
    </section>
  );
}
