import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { asCard, audiDisclosureBadges, endingSoonListing, liveListing, retainedCollisionBadges, sellerDisclosure, soldListing } from "../../../test/fixtures.mjs";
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
    expect(pills[0].querySelector('svg[data-shield-level="unknown"]')).not.toBeNull();
    expect(pills[1].querySelector('svg[data-car-colour="yellow"]')).not.toBeNull();
    expect(pills.map((badge) => badge.textContent)).toEqual([
      "SellerSeller: Green",
      "CarCar: Yellow!Notices",
    ]);
    expect(within(pills[1] as HTMLElement).queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["en", ["Seller 2", "Seller disclosure 2 of 3"], ["Partial history", "Car: Partial vehicle history"]],
    ["he", ["מוכר 2", "גילוי המוכר 2 מתוך 3"], ["היסטוריה חלקית", "הרכב: היסטוריית רכב חלקית"]],
  ] as const)("051e AC-11: in %s, the small shield with the level and the short Car finding, never a link inside the card", (locale, seller, car) => {
    renderInApp(<ListingCard listing={asCard({ ...liveListing(NOW), badges: audiDisclosureBadges() })} />, { locale });
    const [sellerMark, carMark] = [...document.querySelectorAll<HTMLElement>("[data-badge-mark]")];
    expect(sellerMark.querySelector("svg")).toHaveAttribute("data-shield-level", "2");
    expect(sellerMark.querySelector('[aria-hidden="true"]:not(svg)')).toHaveTextContent(seller[0]);
    expect(sellerMark.querySelector(".sr-only")).toHaveTextContent(seller[1]);
    expect(carMark.querySelector("svg")).toHaveAttribute("data-car-colour", "grey");
    expect(carMark.querySelector('[aria-hidden="true"]:not(svg)')).toHaveTextContent(car[0]);
    expect(carMark.querySelector(".sr-only")).toHaveTextContent(car[1]);
    expect(screen.getByRole("article").querySelectorAll("button")).toHaveLength(0);
  });

  it("051e: a card says the dash and a conflict in words; a dated finding without its year falls back to the badge name", () => {
    const badges = [sellerDisclosure({ groups: ["service"] }), retainedCollisionBadges()[1]];
    const { unmount } = renderInApp(<ListingCard listing={asCard({ ...liveListing(NOW), badges })} />);
    const [sellerMark, carMark] = [...document.querySelectorAll<HTMLElement>("[data-badge-mark]")];
    expect(sellerMark).toHaveTextContent("Seller —");
    expect(sellerMark.querySelector(".sr-only")).toHaveTextContent("no level");
    // The summary carries no reasons, so it has no year to name: the card says "Car".
    expect(carMark.querySelector('[aria-hidden="true"]:not(svg)')).toHaveTextContent(/^Car$/);
    unmount();
    renderInApp(<ListingCard listing={asCard({ ...liveListing(NOW), badges: [sellerDisclosure({ groups: ["basics"], conflict: true })] })} />);
    expect(document.querySelector("[data-badge-mark='seller']")).toHaveTextContent("Seller: conflict");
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
