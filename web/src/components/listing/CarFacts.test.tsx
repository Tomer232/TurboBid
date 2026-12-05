import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ListingDetailOut } from "@/lib/api/types";
import { liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { CarFacts } from "./CarFacts";
import { DocumentFacts } from "./DocumentFacts";

const listing: ListingDetailOut = liveListing(Date.parse("2026-12-04T10:00:00Z"));

describe("the car and its documents on the listing page (W-2)", () => {
  it("AC-7: inside the Hebrew page, the plate and the mileage read left to right in mono", () => {
    renderInApp(<CarFacts listing={listing} />, { locale: "he" });
    for (const text of ["8123456", "86,400"]) {
      const value = screen.getByText(text);
      expect(value).toHaveAttribute("dir", "ltr");
      expect(value).toHaveClass("number");
    }
    expect(screen.getByText("(אומת במסמך)", { exact: false })).toBeInTheDocument();
  });

  it("I-7.a: closed value sets come from the catalogue", () => {
    renderInApp(<CarFacts listing={listing} />, { locale: "he" });
    expect(screen.getByText("בנזין")).toBeInTheDocument();
    expect(screen.getByText("אוטומטית")).toBeInTheDocument();
  });

  it("shows each verified document fact with its value, quote and page, never a file name", () => {
    renderInApp(<DocumentFacts documents={listing.documents} />);
    expect(screen.getByText("Claim 1: damage")).toBeInTheDocument();
    expect(screen.getByText("Partial damage")).toBeInTheDocument();
    expect(screen.getByText("Brakes")).toBeInTheDocument();
    expect(screen.getByText("Fault")).toBeInTheDocument();
    expect(screen.getByText("רפידות בלם קדמיות שחוקות")).toHaveAttribute("dir", "auto");
    expect(document.body).not.toHaveTextContent(/\.pdf|\.jpg/i);
  });
});
