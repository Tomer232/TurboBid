"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { ListingOut } from "@/lib/api/types";
import { cardsVersion, holdCard, liveCardOf, subscribeToCards, type LiveCard } from "./live-cards";

export interface LiveCardView {
  listing: ListingOut;
  pulse: LiveCard["pulse"];
  /** The price this card speaks, or null when another card on show speaks for the car. */
  announcedPrice: number | null;
  /** Whether this card holds the car's one polite announcement region. */
  announces: boolean;
}

/** The server's version is 0: the first render matches the server's HTML, live data follows. */
function useCardsVersion(): number {
  return useSyncExternalStore(subscribeToCards, cardsVersion, () => 0);
}

/** 056 Demo G: one card's listing kept current from the live feed, with its price pulse and
 * the announcement it speaks, if it is the first card on show for this car. Pass the list's
 * own snapshot, never a listing this hook returned. */
export function useLiveCard(listing: ListingOut): LiveCardView {
  const [holder] = useState(() => Symbol("card"));
  const version = useCardsVersion();

  useEffect(() => holdCard(listing, holder, true), [listing, holder]);

  if (version === 0) return { listing, pulse: null, announcedPrice: null, announces: false };
  const card = liveCardOf(listing);
  const announces = card.announcer === holder;
  return { listing: card.listing, pulse: card.pulse, announcedPrice: announces ? card.announcedPrice : null, announces };
}

/** 056 Demo G: keeps listings current that are not on show yet, such as the masthead's other
 * cars, so each shows today's price the moment it turns up. They announce nothing. */
export function useHeldCards(listings: ListingOut[]): void {
  const [holder] = useState(() => Symbol("held cards"));

  useEffect(() => {
    const releases = listings.map((listing) => holdCard(listing, holder, false));
    return () => releases.forEach((release) => release());
  }, [listings, holder]);
}
