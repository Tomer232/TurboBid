"use client";

import { ArrowDown, ChevronLeft, ChevronRight, MessageSquareText, Pause, Play, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { useBadgeTip, useSpokenBadge } from "@/components/badges/badge-headline";
import { BadgeTip } from "@/components/badges/BadgeTip";
import { CarMark } from "@/components/badges/CarMark";
import { ShieldMark } from "@/components/badges/ShieldMark";
import { CardOpening } from "@/components/card/CardOpening";
import { FactsLine } from "@/components/card/CarSummary";
import { CoverPhoto } from "@/components/card/CoverPhoto";
import { PriceAnnouncement } from "@/components/card/PriceAnnouncement";
import { PulsingPrice } from "@/components/card/PulsingPrice";
import { useHeldCards, useLiveCard } from "@/components/card/useLiveCard";
import { useVisibleCar } from "@/components/card/useVisibleCar";
import { CHAT_INPUT_ID } from "@/components/chat/chat-ids";
import { useConversation } from "@/components/conversation/ConversationProvider";
import { useBuyerListingTitle } from "@/components/listing/BuyerListingName";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import { isPersonalImport } from "@/lib/car";
import { BADGE_ORDER, type BadgeName, type ListingOut } from "@/lib/api/types";
import { timeLeft } from "@/lib/time-left";
import { cn } from "@/lib/utils";
import { useCarPressGuard } from "./car-press";
import { carsOnSale, nextEnd } from "./cars-on-sale";
import { forgetAskedListing, rememberAskedListing, returnIndex } from "./featured-return";
import { LIST_ID } from "./list-id";
import { useCarousel, type Carousel, type HoldReason } from "./useCarousel";

// RC-2: the actions sit above the car's stretched link, so each stays its own control.
const ACTION =
  "relative z-2 inline-flex min-h-12 items-center gap-2 rounded-sm px-5 font-semibold whitespace-nowrap no-underline";

// The setTimeout limit, about 24 days.
const LONGEST_TIMER_MS = 2 ** 31 - 1;

// The page can share the viewport with chat. Size the name against the spread itself.
const HEADLINE = "type-display text-[clamp(38px,4.8cqi,80px)] leading-[0.95] wrap-anywhere";

// The header's wordmark at the headline's size: condensed italic capitals, "Bid" in vermilion.
const WORDMARK =
  "font-wordmark text-[clamp(48px,5.4cqi,96px)] leading-[0.88] font-extrabold tracking-[-0.05em] whitespace-nowrap text-ink italic";

// The cross-fade between covers; reduced motion switches at once. Anchored to the top right so
// the orange DEMO label printed in that corner of the demo photos is never cropped, and keeps the
// margin the photo gives it; the bottom, under the controls, takes the crop instead.
const COVER = "object-cover object-right-top transition-opacity duration-500 motion-reduce:transition-none";

/** The buyer-facing name without its trailing year, and that year, for two lines. */
function splitYear(name: string, listing: ListingOut): [string, string] {
  const year = isPersonalImport(listing.car) ? null : listing.car.year;
  const suffix = year == null ? "" : ` ${year}`;
  return suffix && name.endsWith(suffix) ? [name.slice(0, -suffix.length), String(year)] : [name, ""];
}

function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** 059C CC-1: Ask opens the shown car's own page with its conversation open. The car is the
 * one this render shows, fixed at the click; the rotation stops so the photo cannot change
 * under the buyer. With no car on sale, Ask goes to the chat bar. */
function AskAction({ listing, onAsk }: { listing: ListingOut | undefined; onAsk: () => void }) {
  const t = useTranslations("masthead");
  const { requestListingChat } = useConversation();
  const className = `${ACTION} bg-ink text-surface-0 hover:bg-ink-soft hover:text-surface-0`;
  const content = (
    <>
      <MessageSquareText size={18} strokeWidth={1.75} aria-hidden="true" />
      {t("ask")}
    </>
  );
  if (!listing) {
    return (
      <a href={`#${CHAT_INPUT_ID}`} className={className} data-car-control="">
        {content}
      </a>
    );
  }

  function ask(event: MouseEvent<HTMLAnchorElement>) {
    if (!listing || !isPlainClick(event)) return;
    onAsk();
    rememberAskedListing(listing.id);
    requestListingChat(listing.id);
  }

  return (
    <Link
      href={`/listings/${listing.id}`}
      prefetch={false}
      className={className}
      data-ask-listing={listing.id}
      data-car-control={listing.id}
      onClick={ask}
    >
      {content}
    </Link>
  );
}

function Actions({ listing, onAsk }: { listing: ListingOut | undefined; onAsk: () => void }) {
  const t = useTranslations("masthead");
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
      {/* Keyed by the car, as the car's link is: a press begun on one car's Ask that ends after
          the car on show changed releases on a removed element and asks about no car. */}
      <AskAction key={listing?.id} listing={listing} onAsk={onAsk} />
      <a href={`#${LIST_ID}`} className={`${ACTION} px-0 text-ink hover:text-brand`}>
        {t("browse")}
        <ArrowDown size={18} strokeWidth={1.75} aria-hidden="true" />
      </a>
    </div>
  );
}

/** A figure under its small label. */
function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="type-label text-ink-muted">{label}</dt>
      <dd className="flex h-10 items-center">{children}</dd>
    </div>
  );
}

const MARK_TONES = {
  green: "[&_svg]:fill-verified-tint [&_svg]:text-verified-mark",
  yellow: "[&_svg]:fill-seller-tint [&_svg]:text-seller-mark",
  red: "[&_svg]:fill-flag-tint [&_svg]:text-flag-mark",
  grey: "[&_svg]:fill-surface-2",
};

interface MastheadBadgesProps extends Pick<ListingOut, "badges"> {
  onTipOpenChange: (badge: BadgeName, open: boolean) => void;
}

/** RV-3, 051e: a missing check has no level or finding, even on a partially evaluated car. Each
 * mark and its caption together are as tall as a Figure, so the captions add no height.
 * RC-4: each mark is its own button, at least 44px, whose tip lists only that badge's earned
 * groups, conflict or finding. Each mark sits at its button's inline end, so the button's start
 * padding is most of the gap between the marks and the last mark still ends the row.
 * U3.2a: one tip is open at a time, whichever input opened it last, and it takes its own line
 * under the figures, so it never covers the facts and name above or the two ways in below. */
function MastheadBadges({ badges, onTipOpenChange }: MastheadBadgesProps) {
  const t = useTranslations();
  const spoken = useSpokenBadge();
  const tip = useBadgeTip();
  const tipId = useId();
  const [openBadge, setOpenBadge] = useState<BadgeName | null>(null);
  const setOpen = (name: BadgeName) => (open: boolean) =>
    setOpenBadge((current) => (open ? name : current === name ? null : current));

  // The open tip holds the carousel, and releases it when it closes or leaves with its car.
  const holdCarousel = useRef(onTipOpenChange);
  useEffect(() => {
    holdCarousel.current = onTipOpenChange;
  });
  useEffect(() => {
    if (openBadge === null) return;
    holdCarousel.current(openBadge, true);
    return () => holdCarousel.current(openBadge, false);
  }, [openBadge]);

  // WCAG 1.4.13: the pointer can move from a mark onto its tip; leaving both closes it.
  const closeOnMouseLeave = (event: PointerEvent) => {
    if (event.pointerType === "mouse") setOpenBadge(null);
  };

  return (
    <div className="contents" onPointerLeave={closeOnMouseLeave}>
      <div
        data-badge-pair
        className="ms-auto flex shrink-0 items-end gap-[max(0px,min(3.2cqi,16px)_-_8px)] @[480px]:border-s @[480px]:border-line @[480px]:ps-[4cqi]"
      >
        {BADGE_ORDER.map((name) => {
          const badge = badges.find((item) => item.badge === name);
          const colour = badge?.colour ?? "grey";
          const status = badge ? spoken(badge) : t("card.badge_colour", {
            badge: t(`badges.${name}`), colour: t("card.not_checked"),
          });
          const label = badge?.has_notice ? `${status}. ${t("badges.notice_heading")}` : status;
          return (
            <BadgeTip
              key={name}
              open={openBadge === name}
              onOpenChange={setOpen(name)}
              tipId={`${tipId}-${name}`}
              buttonClassName="flex min-h-11 min-w-11 justify-end ps-2"
            >
              <span
                role="img"
                aria-label={label}
                data-badge-mark={name}
                data-colour={colour}
                className={cn(
                  "flex flex-col items-center gap-0.5",
                  MARK_TONES[colour],
                  name === "seller" ? "[&_svg]:h-[min(7.6cqi,36px)] [&_svg]:w-auto" : "[&_svg]:size-[min(8.4cqi,40px)]",
                )}
              >
                <span className="flex h-10 items-center">
                  {name === "seller" ? (
                    <ShieldMark level={badge?.seller_level} groups={undefined} colour={colour} size="masthead" />
                  ) : (
                    <CarMark colour={colour} size={48} />
                  )}
                </span>
                {/* The status above is what a screen reader hears; the caption only names the mark.
                    In a narrow column the Hebrew caption drops to the English label size, leaving
                    room for a long Hebrew countdown. */}
                <span
                  aria-hidden="true"
                  data-badge-caption
                  className="type-label whitespace-nowrap text-ink-muted @max-[340px]:rtl:text-[11px]"
                >
                  {t(`masthead.badge_captions.${name}`)}
                </span>
              </span>
            </BadgeTip>
          );
        })}
      </div>
      {/* The tips' line under the figures, shown only while a tip is open. Its empty part lets a
          click through to the car's link; the tip itself takes the click, so a tap on it opens
          nothing, and its edge above bridges the gap from the marks. */}
      <div hidden={openBadge === null} data-badge-tips className="pointer-events-none flex basis-full justify-end">
        {BADGE_ORDER.map((name) => (
          <span
            key={name}
            id={`${tipId}-${name}`}
            role="tooltip"
            hidden={openBadge !== name}
            className="type-body-sm pointer-events-auto relative w-max max-w-[min(100%,16rem)] rounded-sm border border-ink bg-surface-0 px-2.5 py-1.5 text-start text-ink shadow-float before:absolute before:inset-x-0 before:bottom-full before:h-2"
          >
            {tip(badges.find((item) => item.badge === name)).map((item) => (
              <span key={item} className="block">
                {item}
              </span>
            ))}
          </span>
        ))}
      </div>
    </div>
  );
}

interface AuctionFiguresProps {
  listing: ListingOut;
  /** 056 Demo G: the key of a newly accepted price's pulse, or null. */
  pulseKey: number | null;
  onTipOpenChange: (badge: BadgeName, open: boolean) => void;
}

/** Size the figures against the text column, which can be narrower beside chat than on a phone.
 * RC-2: the figures lie above the car's link but let a click through; only the marks take it. */
function AuctionFigures({ listing, pulseKey, onTipOpenChange }: AuctionFiguresProps) {
  const t = useTranslations("auction");
  const formats = useFormats();
  const price = listing.current_price ?? listing.starting_price;
  const longPrice = price >= 1_000_000;
  return (
    <div className="pointer-events-none relative z-2 @container">
      {/* RC-4: two 44px badge buttons need room beside a long Hebrew countdown at 320px; the
          narrowest columns trade a little of the gap, and only if that is still not enough
          does the pair move as a group to its own row, never squeezing the countdown. */}
      <div className="flex flex-wrap items-end gap-x-1.5 gap-y-2 @max-[310px]:gap-x-0.5">
        <dl className="flex min-w-0 items-end gap-[clamp(6px,6cqi_-_11px,28px)] @max-[310px]:gap-[3px]">
          <Figure label={listing.current_price === null ? t("starting_price") : t("high_bid")}>
            <span className={cn(
              "font-mono leading-10 font-semibold tracking-[-0.03em]",
              longPrice ? "text-[clamp(13px,4.6cqi,32px)]" : "text-[clamp(18px,6.8cqi,32px)]",
            )}>
              <PulsingPrice pulseKey={pulseKey}>
                <Ltr>{formats.price(price)}</Ltr>
              </PulsingPrice>
            </span>
          </Figure>
          {listing.ends_at && (
            <Figure label={t("time_left")}>
              <span className={cn(
                "type-data rtl:font-sans",
                longPrice ? "text-[clamp(13px,4cqi,22px)]" : "text-[clamp(14px,4.4cqi,22px)]",
                "leading-10",
              )}>
                <TimeLeftText left={timeLeft(listing.ends_at, Date.parse(listing.server_time))} />
              </span>
            </Figure>
          )}
        </dl>
        <MastheadBadges badges={listing.badges} onTipOpenChange={onTipOpenChange} />
      </div>
    </div>
  );
}

interface CarOnSaleProps {
  listing: ListingOut;
  hold: (reason: HoldReason, held: boolean) => void;
  /** 065G: the carousel, which holds this car's photo and name line, and which slide shows. */
  carousel: RefObject<HTMLElement | null>;
  slide: { index: number; count: number };
}

/** A plain click opens the car in this tab: from then on the masthead keeps that car (RC-2). */
function opensHere(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** RV-3: the current car's name and year (the page's h1), its facts, its price and time left.
 * RC-2: the name is the car's one link, stretched over the whole masthead, photo included.
 * 056 Demo G: its price and time left follow the live feed. */
function CarOnSale({ listing: snapshot, hold, carousel, slide }: CarOnSaleProps) {
  const t = useTranslations();
  const { listing, pulse, announcedPrice, announces } = useLiveCard(snapshot);
  const title = useBuyerListingTitle(listing);
  useVisibleCar({ root: carousel, section: "carousel", listing, name: title, slide });
  const [name, year] = splitYear(title, listing);

  return (
    <div className="flex flex-col gap-4">
      <p className="type-label flex items-center gap-2.5 uppercase">
        <span className="rule-dash" aria-hidden="true" />
        {t("masthead.on_sale")}
      </p>
      <h1 data-car-identity className={HEADLINE}>
        <Link
          href={`/listings/${listing.id}`}
          data-listing={listing.id}
          data-car-control={listing.id}
          // RC-1: turning through seven cars must not fetch seven car pages.
          prefetch={false}
          className="text-ink no-underline after:absolute after:inset-0 after:z-1"
          onClick={(event) => opensHere(event) && hold("opening", true)}
        >
          <Foreign>{name}</Foreign>
          {/* The space keeps the name and year apart when read aloud; the line break hides it. */}
          {year && <> <span className="year block text-[0.82em]">{year}</span></>}
          {/* 061E U4.5: on the photo's top corner, as on a card, above the photo's layer. */}
          <CardOpening className="z-3" />
        </Link>
      </h1>
      <FactsLine listing={listing} className="text-[18px] text-ink-soft" />
      <AuctionFigures
        listing={listing}
        pulseKey={pulse?.key ?? null}
        onTipOpenChange={(badge, open) => hold(`tip:${badge}`, open)}
      />
      {announces && <PriceAnnouncement name={title} price={announcedPrice} />}
    </div>
  );
}

interface CarIndicatorProps {
  listing: ListingOut;
  current: boolean;
  onShow: () => void;
}

/** RV-4: one thin dash per car, the current one in signal red, each in a 44px target. */
function CarIndicator({ listing, current, onShow }: CarIndicatorProps) {
  const t = useTranslations("masthead");
  const name = useBuyerListingTitle(listing);
  return (
    <button
      type="button"
      className="grid size-11 cursor-pointer place-items-center"
      aria-label={t("show_car", { name })}
      aria-current={current ? "true" : undefined}
      onClick={onShow}
    >
      {/* The faint ink edge keeps a pale dash visible on a pale photo. */}
      <span className={cn("block h-0.5 w-6 rounded-full ring-1 ring-ink/20", current ? "bg-signal" : "bg-surface-3")} />
    </button>
  );
}

interface CarArrowProps {
  label: string;
  Icon: LucideIcon;
  onClick: () => void;
}

/** RV-4: a small translucent chevron inside a 44px target, mirrored in Hebrew. 061I: dark
 * enough for 3:1 over a white photo or the pale "No photo" ground. */
function CarArrow({ label, Icon, onClick }: CarArrowProps) {
  return (
    <button type="button" className="group grid size-11 cursor-pointer place-items-center rounded-full" onClick={onClick}>
      <span className="grid size-8 place-items-center rounded-full bg-ink/70 text-surface-0 backdrop-blur-sm transition-colors group-hover:bg-ink/85">
        <Icon className="directional" size={16} strokeWidth={2} aria-hidden="true" />
      </span>
      <span className="sr-only">{label}</span>
    </button>
  );
}

/** A1, WCAG 2.2.2: pauses and resumes the automatic turn, in a 44px target like the arrows.
 * Under reduced motion nothing turns, so it is not offered. */
function PauseSwitch({ carousel }: { carousel: Carousel }) {
  const t = useTranslations("masthead");
  const Icon = carousel.paused ? Play : Pause;
  return (
    <button
      type="button"
      data-carousel-pause
      className="group grid size-11 cursor-pointer place-items-center rounded-full motion-reduce:hidden"
      onClick={() => carousel.setPaused(!carousel.paused)}
    >
      <span className="grid size-8 place-items-center rounded-full bg-ink/70 text-surface-0 backdrop-blur-sm transition-colors group-hover:bg-ink/85">
        <Icon size={14} strokeWidth={2} aria-hidden="true" />
      </span>
      <span className="sr-only">{carousel.paused ? t("resume") : t("pause")}</span>
    </button>
  );
}

/** RC-3: where the shown car is among them, for a column too narrow for a bar per car. 061I:
 * its ground keeps the figures at 4.5:1 over a white photo or the pale "No photo" ground. */
function CarPosition({ current, total }: { current: number; total: number }) {
  const t = useTranslations("masthead");
  return (
    <p data-car-position className="type-data flex h-11 items-center @min-[480px]/photo:hidden">
      <span aria-hidden="true" className="rounded-full bg-ink/80 px-2.5 py-1 text-surface-0 backdrop-blur-sm">
        <Ltr>{`${current} / ${total}`}</Ltr>
      </span>
      <span className="sr-only">{t("position", { current, total })}</span>
    </p>
  );
}

/** RV-3, RV-4: every car's cover stacked in one fixed box, the current one shown; the bars, or
 * on a narrow column the position, and the arrows at the bottom. RC-2: the box lies above the
 * car's link and lets a click through to it; only the controls take one. */
function CarPhotos({ listings, carousel }: { listings: ListingOut[]; carousel: Carousel }) {
  const t = useTranslations();

  return (
    <div
      data-masthead-photo
      data-car-photo
      className="pointer-events-none relative z-2 aspect-5/3 min-w-0 overflow-hidden bg-surface-2 @container/photo max-lg:order-first"
    >
      <div className="absolute inset-0 grid place-items-center text-ink">
        {/* Every car keeps its own cover, so a cover that fails after the car changed leaves
            the car on show intact. Only the car on show shows its "No photo" text. */}
        {listings.map((car, index) => (
          <CoverPhoto
            key={car.id}
            path={car.photos[0]?.url}
            sizes="(max-width: 1023px) 100vw, 60vw"
            preload={index === 0}
            className={cn(COVER, index === carousel.index ? "opacity-100" : "opacity-0")}
            fallbackClassName={index === carousel.index ? "type-body-sm" : undefined}
          />
        ))}
      </div>
      {listings.length > 1 && (
        <div className="absolute inset-x-2 bottom-1 flex items-center justify-between gap-2">
          <CarPosition current={carousel.index + 1} total={listings.length} />
          <div className="pointer-events-auto hidden @min-[480px]/photo:flex">
            {listings.map((car, index) => (
              <CarIndicator key={car.id} listing={car} current={index === carousel.index} onShow={() => carousel.show(index)} />
            ))}
          </div>
          <div className="pointer-events-auto flex">
            <PauseSwitch carousel={carousel} />
            <CarArrow label={t("masthead.previous")} Icon={ChevronLeft} onClick={carousel.previous} />
            <CarArrow label={t("masthead.next")} Icon={ChevronRight} onClick={carousel.next} />
          </div>
        </div>
      )}
    </div>
  );
}

/** The headline when no car is on sale: the TurboBid wordmark, so nothing reads as a car on sale.
 * The page's hidden h1 names the page, so this stays an h2. */
function BrandHeadline() {
  return (
    <h2 id="masthead-title" className={WORDMARK}>
      <span lang="en" dir="ltr">
        Turbo<span className="text-brand">Bid</span>
      </span>
    </h2>
  );
}

/** RC-1: the ranked cars still on sale, by the server's clock. A car leaves the moment its
 * auction ends, even while its close is still waiting to be processed. */
function useCarsOnSale(listings: ListingOut[]): ListingOut[] {
  const serverNow = listings.length > 0 ? Date.parse(listings[0].server_time) : 0;
  const [checkedAt, setCheckedAt] = useState(serverNow);
  const now = Math.max(checkedAt, serverNow);
  const cars = useMemo(() => carsOnSale(listings, now), [listings, now]);
  // The server clock's lead over this device, taken once per server snapshot, so each later
  // end is read on the server's clock however long the page stays open.
  const serverLead = useRef(0);
  useEffect(() => {
    serverLead.current = serverNow - Date.now();
  }, [serverNow]);

  useEffect(() => {
    const end = nextEnd(cars, now);
    if (end === null) return;
    const timer = setTimeout(
      () => setCheckedAt(Date.now() + serverLead.current),
      Math.min(Math.max(end - now, 0), LONGEST_TIMER_MS),
    );
    return () => clearTimeout(timer);
  }, [cars, now, serverNow]);

  return cars;
}

/** RV-1 to RV-5, 059 RC-1 to RC-4: the home page's opening spread. A carousel of up to seven
 * ranked live cars: the current car's cover beside its name, price and time left, then the two
 * ways in. With no car on sale, the headline and the two ways in alone. */
export function Masthead({ listings }: { listings: ListingOut[] }) {
  const t = useTranslations("masthead");
  const cars = useCarsOnSale(listings);
  // 056 Demo G: the cars not on show stay current too. Live data never changes which cars
  // show or their order, so nothing moves under a finger.
  useHeldCards(cars);
  const ids = useMemo(() => cars.map((car) => car.id), [cars]);
  // CC-3: Back from a car asked about features that car again, with a full interval.
  const carousel = useCarousel(ids, () => returnIndex(ids));
  const listing = cars[carousel.index];
  const carPressGuard = useCarPressGuard();
  const section = useRef<HTMLElement>(null);
  useEffect(forgetAskedListing, []);

  return (
    <section
      ref={section}
      aria-roledescription={listing ? t("carousel") : undefined}
      aria-label={listing ? t("on_sale") : undefined}
      aria-labelledby={listing ? undefined : "masthead-title"}
      {...carousel.holdHandlers}
      {...carPressGuard}
      className={cn(
        "@container relative -mx-4 -mt-6 grid border-b border-ink md:-mx-[clamp(16px,4.3vw,56px)]",
        listing && "grid-cols-[0.82fr_1.18fr] max-lg:grid-cols-1",
      )}
    >
      <div className="flex min-w-0 flex-col justify-center gap-8 px-[clamp(16px,3cqi,56px)] py-[clamp(28px,4cqi,58px)] @max-[340px]:px-2">
        {/* RC-2, RC-4: keyed by the car, so when the car on show changes (a turn, its end, a refresh)
            its link is a new element: a press begun on the old car opens nothing, and the old
            car's open tips close and release their hold. */}
        {listing ? (
          <CarOnSale
            key={listing.id}
            listing={listing}
            hold={carousel.hold}
            carousel={section}
            slide={{ index: carousel.index, count: cars.length }}
          />
        ) : <BrandHeadline />}
        <Actions listing={listing} onAsk={carousel.pause} />
      </div>
      {listing && <CarPhotos listings={cars} carousel={carousel} />}
    </section>
  );
}
