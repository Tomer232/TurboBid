import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ListingOut } from "@/lib/api/types";
import { asCard, endingSoonListing, LISTING_IDS, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { EndingSoon } from "./EndingSoon";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const MAZDA: ListingOut = asCard(liveListing(NOW));
const TOYOTA: ListingOut = asCard(endingSoonListing(NOW));

function otherCars(count: number): ListingOut[] {
  return Array.from({ length: count }, (_, index) => ({ ...TOYOTA, id: `other-${index}` }));
}

describe("the Ending soon sidebar (CP-12)", () => {
  it("AC-25: shows up to 4 other live cars and never this one", () => {
    renderInApp(<EndingSoon endingFirst={[MAZDA, ...otherCars(5)]} listingId={LISTING_IDS.live} />);
    const sidebar = screen.getByRole("complementary", { name: "Ending soon" });
    const cards = within(sidebar).getAllByRole("article");
    expect(cards).toHaveLength(4);
    expect(within(sidebar).queryByText("Mazda 3 Sport 2019")).toBeNull();
    expect(cards.map((card) => within(card).getByRole("link").getAttribute("href"))).toEqual([
      "/en/listings/other-0",
      "/en/listings/other-1",
      "/en/listings/other-2",
      "/en/listings/other-3",
    ]);
  });

  it("AC-25: with no other live car, no sidebar at all", () => {
    const { container } = renderInApp(<EndingSoon endingFirst={[MAZDA]} listingId={LISTING_IDS.live} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("a failed request shows its message in the sidebar only", () => {
    const problem = { status: 503, code: "service_unavailable", request_id: "r-1" };
    renderInApp(<EndingSoon endingFirst={problem} listingId={LISTING_IDS.live} />);
    expect(within(screen.getByRole("complementary")).getByRole("alert")).toBeInTheDocument();
  });
});

describe("the compact card (CD-6)", () => {
  it("shows the name, the time left and the starting price when there is no bid, as one link", () => {
    renderInApp(<EndingSoon endingFirst={[TOYOTA]} listingId={LISTING_IDS.live} />);
    const card = screen.getByRole("article");
    expect(within(card).getByRole("link")).toHaveTextContent("Toyota Corolla 2021");
    expect(card).toHaveTextContent("Time left 00:30:00");
    expect(card).toHaveTextContent("Starting price ₪95,000");
    expect(card).toHaveTextContent("No photo");
  });

  it("shows the current bid and the cover when there is one, in Hebrew", () => {
    renderInApp(<EndingSoon endingFirst={[MAZDA]} listingId={LISTING_IDS.endingSoon} />, { locale: "he" });
    const card = screen.getByRole("article");
    expect(within(card).getByRole("link")).toHaveTextContent("Mazda 3 Sport 2019");
    expect(card).toHaveTextContent("הצעה נוכחית");
    expect(within(card).getByText(/72,500/)).toHaveAttribute("dir", "ltr");
    expect(card.querySelector("img")).toHaveAttribute("loading", "lazy");
  });
});
