import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { asCard, endingSoonListing, liveListing, soldListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { ListingCard } from "./ListingCard";

const NOW = Date.parse("2026-12-04T10:00:00Z");

function pill(card: HTMLElement): HTMLElement {
  return card.querySelector("p")!;
}

describe("the listing card (CD-1 to CD-5)", () => {
  it("AC-3 (CD-1): the pill holds the time left and the current bid", () => {
    renderInApp(<ListingCard listing={asCard(liveListing(NOW))} />);
    const card = screen.getByRole("article");
    expect(pill(card)).toHaveTextContent("Time left 2d 3h");
    expect(pill(card)).toHaveTextContent("Current bid ₪72,500");
    expect(within(pill(card)).getByText("₪72,500")).toHaveAttribute("dir", "ltr");
  });

  it("AC-3 (CD-1): with no bids the pill holds the starting price", () => {
    renderInApp(<ListingCard listing={asCard(endingSoonListing(NOW))} />);
    expect(pill(screen.getByRole("article"))).toHaveTextContent("Time left 00:30:00Starting price ₪95,000");
  });

  it("AC-3 (CD-1): a closed listing shows its outcome in the pill", () => {
    renderInApp(<ListingCard listing={asCard(soldListing(NOW))} />);
    expect(pill(screen.getByRole("article"))).toHaveTextContent(/^Sold$/);
  });

  it("AC-3 (CD-2), spec 026: the commercial title, then mileage and gearbox", () => {
    renderInApp(<ListingCard listing={asCard(liveListing(NOW))} />);
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Mazda 3 Sport 2019");
    expect(screen.getByText(/86,400/).closest("p")).toHaveTextContent("86,400 km · Automatic");
  });

  it("037c AC-3 (TB-3): two ordered badge marks with a labelled notice and no popover", () => {
    renderInApp(<ListingCard listing={asCard(liveListing(NOW))} />);
    const pills = [...document.querySelectorAll("[data-colour]")];
    expect(pills.map((badge) => badge.getAttribute("data-badge-mark"))).toEqual(["seller", "car"]);
    expect(pills.map((badge) => badge.getAttribute("data-colour"))).toEqual(["green", "yellow"]);
    for (const badge of pills) {
      expect(badge.querySelector(`svg[data-icon="${badge.getAttribute("data-colour")}"]`)).not.toBeNull();
    }
    expect(pills.map((badge) => badge.textContent)).toEqual([
      "SellerSeller: Green",
      "CarCar: Yellow!Notices",
    ]);
    expect(within(pills[1] as HTMLElement).queryByRole("button")).not.toBeInTheDocument();
  });

  it("AC-3 (CD-3): with no badges yet, the checks-not-ready line", () => {
    renderInApp(<ListingCard listing={{ ...asCard(liveListing(NOW)), badges: [] }} />);
    expect(screen.getByText("Checks not ready")).toBeInTheDocument();
  });

  it("AC-3: a listing with no photo shows the placeholder", () => {
    renderInApp(<ListingCard listing={asCard(endingSoonListing(NOW))} />);
    expect(screen.getByText("No photo")).toBeInTheDocument();
  });

  it("CD-4: the card links to its car page", () => {
    renderInApp(<ListingCard listing={asCard(liveListing(NOW))} />);
    expect(screen.getByRole("link", { name: "Mazda 3 Sport 2019" })).toHaveAttribute(
      "href",
      `/en/listings/${liveListing(NOW).id}`,
    );
  });

  it("CD-5: a search result carries its why line in the request's language", () => {
    renderInApp(<ListingCard listing={asCard(liveListing(NOW))} why={{ text: "רכב משפחתי", language: "he" }} />);
    const why = screen.getByText("רכב משפחתי");
    expect(why).toHaveAttribute("lang", "he");
    expect(why).toHaveAttribute("dir", "rtl");
  });

  it("I-4, spec 026: on the Hebrew page the commercial name is isolated and mileage reads left to right", () => {
    renderInApp(<ListingCard listing={asCard(endingSoonListing(NOW))} />, { locale: "he" });
    expect(screen.getByText("Toyota Corolla 2021")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("41,000")).toHaveAttribute("dir", "ltr");
  });

  it.each([
    ["he", "מאזדה 3 שמורה, טסט עד מאי"],
    ["en", "Mazda 3, test valid until May"],
  ] as const)("AC-28 (spec 021): a car with no name shows the seller's title in /%s's language", (locale, title) => {
    const personalImport = { ...asCard(liveListing(NOW)), car: { plate: "8123456", status: "personal_import" as const } };
    renderInApp(<ListingCard listing={personalImport} />, { locale });
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(title);
  });
});
