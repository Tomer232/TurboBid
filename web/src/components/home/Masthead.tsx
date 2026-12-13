"use client";

import { ArrowDown, ChevronLeft, ChevronRight, MessageSquareText, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { useEffect, type MouseEvent, type ReactNode } from "react";
import { useSpokenBadge } from "@/components/badges/badge-headline";
import { CarMark } from "@/components/badges/CarMark";
import { ShieldMark } from "@/components/badges/ShieldMark";
import { FactsLine } from "@/components/card/CarSummary";
import { CHAT_INPUT_ID } from "@/components/chat/chat-ids";
import { useConversation } from "@/components/conversation/ConversationProvider";
import { useBuyerListingTitle } from "@/components/listing/BuyerListingName";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import { isPersonalImport } from "@/lib/car";
import { photoSource } from "@/lib/api/listing-browser";
import { BADGE_ORDER, type ListingOut } from "@/lib/api/types";
import { timeLeft } from "@/lib/time-left";
import { cn } from "@/lib/utils";
import { forgetAskedListing, rememberAskedListing, returnIndex } from "./featured-return";
import { LIST_ID } from "./list-id";
import { useCarousel, type Carousel } from "./useCarousel";

const ACTION = "inline-flex min-h-12 items-center gap-2 rounded-sm px-5 font-semibold whitespace-nowrap no-underline";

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
  if (!listing) return <a href={`#${CHAT_INPUT_ID}`} className={className}>{content}</a>;

  function ask(event: MouseEvent<HTMLAnchorElement>) {
    if (!listing || !isPlainClick(event)) return;
    onAsk();
    rememberAskedListing(listing.id);
    requestListingChat(listing.id);
  }

  return (
    <Link href={`/listings/${listing.id}`} className={className} data-ask-listing={listing.id} onClick={ask}>
      {content}
    </Link>
  );
}

function Actions({ listing, onAsk }: { listing: ListingOut | undefined; onAsk: () => void }) {
  const t = useTranslations("masthead");
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
      <AskAction listing={listing} onAsk={onAsk} />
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

/** RV-3, 051e: a missing check has no level or finding, even on a partially evaluated car. Each
 * mark and its caption together are as tall as a Figure, so the captions add no height. */
function MastheadBadges({ badges }: Pick<ListingOut, "badges">) {
  const t = useTranslations();
  const spoken = useSpokenBadge();
  return (
    <div className="ms-auto flex shrink-0 items-end gap-[min(3.2cqi,16px)] @[480px]:border-s @[480px]:border-line @[480px]:ps-[4cqi]">
      {BADGE_ORDER.map((name) => {
        const badge = badges.find((item) => item.badge === name);
        const colour = badge?.colour ?? "grey";
        const status = badge ? spoken(badge) : t("card.badge_colour", {
          badge: t(`badges.${name}`), colour: t("card.not_checked"),
        });
        const label = badge?.has_notice ? `${status}. ${t("badges.notice_heading")}` : status;
        return (
          <span
            key={name}
            role="img"
            aria-label={label}
            title={label}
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
        );
      })}
    </div>
  );
}

/** Size the figures against the text column, which can be narrower beside chat than on a phone. */
function AuctionFigures({ listing }: { listing: ListingOut }) {
  const t = useTranslations("auction");
  const formats = useFormats();
  const price = listing.current_price ?? listing.starting_price;
  const longPrice = price >= 1_000_000;
  return (
    <div className="@container">
      <div className="flex items-end gap-1.5">
        <dl className="flex min-w-0 items-end gap-[clamp(6px,6cqi_-_11px,28px)]">
          <Figure label={listing.current_price === null ? t("starting_price") : t("high_bid")}>
            <span className={cn(
              "font-mono leading-10 font-semibold tracking-[-0.03em]",
              longPrice ? "text-[clamp(13px,4.6cqi,32px)]" : "text-[clamp(18px,6.8cqi,32px)]",
            )}>
              <Ltr>{formats.price(price)}</Ltr>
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
        <MastheadBadges badges={listing.badges} />
      </div>
    </div>
  );
}

/** RV-3: the current car's name and year (the page's h1), its facts, its price and time left. */
function CarOnSale({ listing }: { listing: ListingOut }) {
  const t = useTranslations();
  const [name, year] = splitYear(useBuyerListingTitle(listing), listing);

  return (
    <div className="flex flex-col gap-4">
      <p className="type-label flex items-center gap-2.5 uppercase">
        <span className="rule-dash" aria-hidden="true" />
        {t("masthead.on_sale")}
      </p>
      <h1 className={HEADLINE}>
        <Foreign>{name}</Foreign>
        {/* The space keeps the name and year apart when read aloud; the line break hides it. */}
        {year && <> <span className="year block text-[0.82em]">{year}</span></>}
      </h1>
      <FactsLine listing={listing} className="text-[18px] text-ink-soft" />
      <AuctionFigures listing={listing} />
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

/** RV-4: a small translucent chevron inside a 44px target, mirrored in Hebrew. */
function CarArrow({ label, Icon, onClick }: CarArrowProps) {
  return (
    <button type="button" className="group grid size-11 cursor-pointer place-items-center rounded-full" onClick={onClick}>
      <span className="grid size-8 place-items-center rounded-full bg-ink/45 text-surface-0 backdrop-blur-sm transition-colors group-hover:bg-ink/75">
        <Icon className="directional" size={16} strokeWidth={2} aria-hidden="true" />
      </span>
      <span className="sr-only">{label}</span>
    </button>
  );
}

/** RV-3, RV-4: every car's cover stacked in one fixed box, the current one shown and linking
 * to its page; the bars and arrows at the bottom. */
function CarPhotos({ listings, carousel }: { listings: ListingOut[]; carousel: Carousel }) {
  const t = useTranslations();
  const listing = listings[carousel.index];
  const name = useBuyerListingTitle(listing);

  return (
    <div className="relative aspect-5/3 min-w-0 overflow-hidden bg-surface-2 max-lg:order-first">
      <Link
        href={`/listings/${listing.id}`}
        aria-label={name}
        className="absolute inset-0 grid place-items-center text-ink no-underline"
        data-listing={listing.id}
      >
        {listings.map((car, index) =>
          car.photos[0] ? (
            <Image
              key={car.id}
              src={photoSource(car.photos[0].url)}
              alt=""
              fill
              preload={index === 0}
              unoptimized
              sizes="(max-width: 1000px) 100vw, 60vw"
              className={cn(COVER, index === carousel.index ? "opacity-100" : "opacity-0")}
            />
          ) : null,
        )}
        {listing.photos.length === 0 && <span className="type-body-sm">{t("card.no_photo")}</span>}
      </Link>
      {listings.length > 1 && (
        <div className="pointer-events-none absolute inset-x-2 bottom-1 flex items-center justify-between gap-2">
          <div className="pointer-events-auto flex">
            {listings.map((car, index) => (
              <CarIndicator key={car.id} listing={car} current={index === carousel.index} onShow={() => carousel.show(index)} />
            ))}
          </div>
          <div className="pointer-events-auto flex">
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

/** RV-1 to RV-5: the home page's opening spread. A carousel of the first ranked live cars: the
 * current car's cover beside its name, price and time left, then the two ways in. With no car
 * on sale, the headline and the two ways in alone. */
export function Masthead({ listings }: { listings: ListingOut[] }) {
  const t = useTranslations("masthead");
  // CC-3: Back from a car asked about features that car again, with a full interval.
  const carousel = useCarousel(listings.length, () => returnIndex(listings.map((car) => car.id)));
  const listing = listings[carousel.index];
  useEffect(forgetAskedListing, []);

  return (
    <section
      aria-roledescription={listing ? t("carousel") : undefined}
      aria-label={listing ? t("on_sale") : undefined}
      aria-labelledby={listing ? undefined : "masthead-title"}
      {...carousel.holdHandlers}
      className={cn(
        "@container -mx-4 -mt-6 grid border-b border-ink md:-mx-[clamp(16px,4.3vw,56px)]",
        listing && "grid-cols-[0.82fr_1.18fr] max-lg:grid-cols-1",
      )}
    >
      <div className="flex min-w-0 flex-col justify-center gap-8 px-[clamp(16px,3cqi,56px)] py-[clamp(28px,4cqi,58px)]">
        {listing ? <CarOnSale listing={listing} /> : <BrandHeadline />}
        <Actions listing={listing} onAsk={carousel.pause} />
      </div>
      {listing && <CarPhotos listings={listings} carousel={carousel} />}
    </section>
  );
}
