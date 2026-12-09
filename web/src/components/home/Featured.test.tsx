import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingOut, PhotoRef } from "@/lib/api/types";
import { asCard, endingSoonListing, greenBadges, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { Featured } from "./Featured";
import { qualifiesForFeatured, type FeaturedCar } from "./featured-cars";

const NOW = Date.parse("2026-12-06T10:00:00Z");
const MAZDA = asCard(liveListing(NOW)) as ListingOut;
const TOYOTA = asCard(endingSoonListing(NOW)) as ListingOut;
const GREEN_MAZDA = asCard({ ...liveListing(NOW), badges: greenBadges() });
const GREEN_TOYOTA = asCard({ ...endingSoonListing(NOW), badges: greenBadges() });

function photos(count: number): PhotoRef[] {
  return Array.from({ length: count }, (_, index) => ({ id: `p-${index}`, url: `/api/v1/listings/x/photos/p-${index}` }));
}

function shownName(): string | null {
  return screen.getByRole("heading", { level: 1 }).textContent;
}

function preferReducedMotion(reduce: boolean) {
  // jsdom has no matchMedia.
  vi.stubGlobal("matchMedia", () => ({ matches: reduce }));
}

const TWO_CARS: FeaturedCar[] = [
  { listing: GREEN_MAZDA, photos: photos(5) },
  { listing: GREEN_TOYOTA, photos: [] },
];

beforeEach(() => {
  vi.useFakeTimers();
  preferReducedMotion(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Featured (HM-1 to HM-5)", () => {
  it("spec 025 (HM-2): the band shows up to five photos, the cover first", () => {
    renderInApp(<Featured cars={TWO_CARS} />);
    const link = screen.getByRole("link", { name: /Mazda 3 Sport 2019/ });
    expect(link).toHaveAttribute("href", `/en/listings/${MAZDA.id}`);
    expect(link.querySelectorAll("img")).toHaveLength(5);
    expect(link.querySelector("img")).toHaveAttribute("alt", "Mazda 3 Sport 2019");
  });

  it("spec 025 (HM-2): a partial band includes every available photo", () => {
    renderInApp(<Featured cars={[{ listing: GREEN_MAZDA, photos: photos(4) }]} />);
    expect(screen.getByRole("link").querySelectorAll("img")).toHaveLength(4);
  });

  it("037c AC-6 (TB-6): requires a green Seller and Car badge before featuring", () => {
    expect(qualifiesForFeatured(MAZDA)).toBe(false);
    expect(qualifiesForFeatured(TOYOTA)).toBe(false);
    expect(qualifiesForFeatured({ ...GREEN_MAZDA, badges: GREEN_MAZDA.badges.slice(0, 1) })).toBe(false);
    expect(qualifiesForFeatured(GREEN_MAZDA)).toBe(true);
    renderInApp(<Featured cars={[TWO_CARS[0]]} />);
    expect(screen.getByText("Featured · all checks green")).toBeInTheDocument();
  });

  it("HM-3, HM-5, spec 026: the pill says Bid and the heading shows the commercial title", () => {
    renderInApp(<Featured cars={TWO_CARS} />);
    expect(screen.getByText("Bid")).toBeInTheDocument();
    expect(shownName()).toBe("Mazda 3 Sport 2019");
    expect(screen.queryByText("Mazda 3, test valid until May")).not.toBeInTheDocument();
    expect(document.querySelectorAll("[data-colour]")).toHaveLength(2);
  });

  it("spec 026: in Hebrew the entire commercial title is directionally isolated", () => {
    renderInApp(<Featured cars={TWO_CARS} />, { locale: "he" });
    expect(screen.getByText("Mazda 3 Sport 2019")).toHaveAttribute("dir", "auto");
    expect(screen.queryByText("מאזדה 3 שמורה, טסט עד מאי")).not.toBeInTheDocument();
    expect(screen.queryByText("Mazda 3, test valid until May")).not.toBeInTheDocument();
  });

  it("AC-9 (HM-4): next and previous change the car; one car has no arrows", () => {
    const { unmount } = renderInApp(<Featured cars={TWO_CARS} />);
    fireEvent.click(screen.getByRole("button", { name: "Next featured car" }));
    expect(shownName()).toBe("Toyota Corolla 2021");
    fireEvent.click(screen.getByRole("button", { name: "Previous featured car" }));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
    unmount();
    renderInApp(<Featured cars={[TWO_CARS[0]]} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("AC-9: advances by itself after 8 seconds", () => {
    renderInApp(<Featured cars={TWO_CARS} />);
    act(() => vi.advanceTimersByTime(7999));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
    act(() => vi.advanceTimersByTime(1));
    expect(shownName()).toBe("Toyota Corolla 2021");
  });

  it("AC-9: not while it is pointed at or focused", () => {
    renderInApp(<Featured cars={TWO_CARS} />);
    const featured = screen.getByRole("region", { name: "Featured" });
    fireEvent.pointerEnter(featured);
    act(() => vi.advanceTimersByTime(20000));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
    fireEvent.pointerLeave(featured);
    fireEvent.focus(screen.getByRole("button", { name: "Next featured car" }));
    act(() => vi.advanceTimersByTime(20000));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
  });

  it("AC-9: never under prefers-reduced-motion", () => {
    preferReducedMotion(true);
    renderInApp(<Featured cars={TWO_CARS} />);
    act(() => vi.advanceTimersByTime(60000));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
  });

  it("I-3 (LG-2): in Hebrew the arrows are the mirrored ones", () => {
    renderInApp(<Featured cars={TWO_CARS} />, { locale: "he" });
    for (const name of ["הרכב המומלץ הקודם", "הרכב המומלץ הבא"]) {
      expect(screen.getByRole("button", { name }).querySelector("svg")).toHaveClass("directional");
    }
  });
});
