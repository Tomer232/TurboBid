import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ListingOut } from "@/lib/api/types";
import { asCard, endingSoonListing, liveListing, soldListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { ListingGrid } from "./ListingGrid";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const cards: ListingOut[] = [asCard(endingSoonListing(NOW)), asCard(liveListing(NOW))];

describe("browse cards (W-1)", () => {
  it("AC-5: keeps the order the API returned", () => {
    renderInApp(<ListingGrid listings={cards} />);
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Toyota Corolla 2021", "Mazda Mazda 3 2019"]);
  });

  it("AC-5: shows three badge colours on each card, each with its icon and word", () => {
    renderInApp(<ListingGrid listings={cards} />);
    for (const card of screen.getAllByRole("article")) {
      const pills = card.querySelectorAll("[data-colour]");
      expect(pills).toHaveLength(3);
      for (const pill of pills) {
        const colour = pill.getAttribute("data-colour");
        expect(pill.querySelector(`svg[data-icon="${colour}"]`)).not.toBeNull();
        expect(pill.textContent?.trim()).not.toBe("");
      }
    }
    const [toyota] = screen.getAllByRole("article");
    expect(within(toyota).getAllByText("Grey")).toHaveLength(2);
    expect(within(toyota).getByText("Green")).toBeInTheDocument();
  });

  it("links the whole card to its listing page", () => {
    renderInApp(<ListingGrid listings={cards} />);
    expect(screen.getByRole("link", { name: /Toyota Corolla/ })).toHaveAttribute(
      "href",
      `/en/listings/${cards[0].id}`,
    );
  });

  it("shows the starting price with no bids, the current bid otherwise, and the time left", () => {
    renderInApp(<ListingGrid listings={cards} />);
    const [toyota, mazda] = screen.getAllByRole("article");
    expect(within(toyota).getByText("Starting price")).toBeInTheDocument();
    expect(within(toyota).getByText("₪95,000")).toBeInTheDocument();
    expect(within(toyota).getByText("00:30:00")).toBeInTheDocument();
    expect(within(mazda).getByText("Current bid")).toBeInTheDocument();
    expect(within(mazda).getByText("2d 3h")).toBeInTheDocument();
  });

  it("shows a closed listing's outcome instead of the time left", () => {
    renderInApp(<ListingGrid listings={[asCard(soldListing(NOW))]} />);
    expect(screen.getByText("Sold")).toBeInTheDocument();
  });

  it("AC-7: a Hebrew title on the English page has its own direction; the price is left to right", () => {
    renderInApp(<ListingGrid listings={[asCard(liveListing(NOW))]} />);
    expect(screen.getByText("מאזדה 3 שמורה, טסט עד מאי")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("₪72,500")).toHaveAttribute("dir", "ltr");
  });

  it("AC-7: an English title on the Hebrew page has its own direction; mileage is left to right", () => {
    renderInApp(<ListingGrid listings={[asCard(endingSoonListing(NOW))]} />, { locale: "he" });
    expect(screen.getByText("Toyota Corolla hybrid, one owner")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("41,000")).toHaveAttribute("dir", "ltr");
    // I-8.a: the Hebrew page shows the Hebrew make and model.
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("טויוטה קורולה 2021");
  });
});
