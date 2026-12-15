"use client";

import { useId, useLayoutEffect, type RefObject } from "react";
import type { ListingOut } from "@/lib/api/types";
import { carFacts, registerVisibleCar, type CarSection } from "./visible-cars";

interface VisibleCarProps {
  /** The element holding the car's photo (`data-car-photo`) and name line (`data-car-identity`). */
  root: RefObject<HTMLElement | null>;
  section: CarSection;
  listing: ListingOut;
  /** The name as the buyer reads it on the card. */
  name: string;
  slide?: { index: number; count: number };
}

/** 065G: keeps this occurrence of a car in the register of shown cars while it is mounted,
 * with the facts it shows now, so a message sent at any instant can be matched to it. */
export function useVisibleCar({ root, section, listing, name, slide }: VisibleCarProps): void {
  const occurrence = useId();
  const slideIndex = slide?.index;
  const slideCount = slide?.count;

  useLayoutEffect(() => {
    return registerVisibleCar(occurrence, {
      root,
      section,
      facts: carFacts(listing, name),
      slide: slideIndex === undefined || slideCount === undefined ? null : { index: slideIndex, count: slideCount },
    });
  }, [occurrence, root, section, listing, name, slideIndex, slideCount]);
}
