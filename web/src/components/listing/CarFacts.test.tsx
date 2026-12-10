import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ListingDetailOut } from "@/lib/api/types";
import { endingSoonListing, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { CarFacts } from "./CarFacts";
import { DocumentFacts } from "./DocumentFacts";

const listing: ListingDetailOut = liveListing(Date.parse("2026-12-04T10:00:00Z"));

/** Each row of the specs table as `label: value`. */
function specRows(selector = "[data-slot=card] dl > div"): string[] {
  return [...document.querySelectorAll(selector)].map(
    (row) => `${row.querySelector("dt")!.textContent}: ${row.querySelector("dd")!.textContent}`,
  );
}

describe("the specs table (CP-9, spec 026)", () => {
  it("AC-24: a row for every value the API returned, in order, with the registry date under them", () => {
    renderInApp(<CarFacts listing={listing} />);
    expect(specRows()).toEqual([
      "Make: Mazda",
      "Model: Mazda 3",
      "Trim: Sport",
      "Year: 2019",
      "Mileage: 86,400 km (confirmed by a document)",
      "Fuel: Petrol",
      "Gearbox: Automatic",
      "Colour: Silver",
      "Current owner: Private",
      "Owners so far: 2",
      "Original use: Leasing",
      "Seller: דנה לוי",
    ]);
    expect(screen.getByText(/^Source: Ministry of Transport registry, data of/)).toHaveTextContent("01/12/2026");
  });

  it("keeps raw registry values in a closed verification disclosure", () => {
    renderInApp(<CarFacts listing={listing} />);
    const verification = screen.getByText("Registry details for verification").closest("details");
    expect(verification).not.toHaveAttribute("open");
    expect(specRows("details dl > div")).toEqual([
      "Registered manufacturer: מאזדה יפן",
      "Registered model: BP3-TEST",
      "Registry model code: FIXTURE-BP3",
      `Plate: ${listing.plate}`,
      `VIN: ${"vin" in listing.car ? listing.car.vin : ""}`,
    ]);
  });

  it("AC-24: no row for a value the API left empty", () => {
    const toyota = endingSoonListing(Date.parse("2026-12-04T10:00:00Z"));
    renderInApp(<CarFacts listing={toyota} />);
    const labels = specRows().map((row) => row.split(":")[0]);
    expect(labels).not.toContain("Colour");
    expect(labels).not.toContain("Original use");
    expect(labels).toContain("Fuel");
  });

  it("AC-24: no registry date line when the listing has none", () => {
    renderInApp(<CarFacts listing={{ ...listing, registry_data_date: null }} />);
    expect(screen.queryByText(/^Source:/)).toBeNull();
  });

  it("a personal import has its mileage and seller in specs and only its plate for verification", () => {
    renderInApp(<CarFacts listing={{ ...listing, car: { plate: listing.plate, status: "personal_import" } }} />);
    expect(specRows().map((row) => row.split(":")[0])).toEqual(["Mileage", "Seller"]);
    expect(specRows("details dl > div")).toEqual([`Plate: ${listing.plate}`]);
    expect(screen.getByText("Personal import: the registry has no model details for this car.")).toBeInTheDocument();
  });

  it("AC-7: inside the Hebrew page, the plate and the mileage read left to right in mono", () => {
    renderInApp(<CarFacts listing={listing} />, { locale: "he" });
    for (const text of [listing.plate, "86,400"]) {
      const value = screen.getByText(text);
      expect(value).toHaveAttribute("dir", "ltr");
      expect(value).toHaveClass("number");
    }
    expect(screen.getByText("(אומת במסמך)", { exact: false })).toBeInTheDocument();
  });

  it("I-7.a, spec 026: closed value sets are localized and commercial names keep their direction", () => {
    renderInApp(<CarFacts listing={listing} />, { locale: "he" });
    expect(screen.getByText("בנזין")).toBeInTheDocument();
    expect(screen.getByText("אוטומטית")).toBeInTheDocument();
    expect(screen.getByText("ליסינג")).toBeInTheDocument();
    expect(screen.getByText("Mazda")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("Mazda 3")).toBeInTheDocument();
  });
});

describe("the documents on the listing page (W-2)", () => {
  it("shows each verified document fact with its value, quote and page, never a file name", () => {
    renderInApp(<DocumentFacts documents={listing.documents} />);
    expect(screen.getByText("Damage type")).toBeInTheDocument();
    expect(screen.getByText("Partial damage")).toBeInTheDocument();
    expect(screen.getByText("Brakes")).toBeInTheDocument();
    expect(screen.getByText("Fault")).toBeInTheDocument();
    expect(screen.getByText("רפידות בלם קדמיות שחוקות")).toHaveAttribute("dir", "auto");
    expect(document.body).not.toHaveTextContent(/\.pdf|\.jpg/i);
  });

  it.each(["en", "he"] as const)("TB-10: an Other document still shows its catalogue facts in %s", (locale) => {
    renderInApp(<DocumentFacts documents={[{
      ...listing.documents[0],
      document_type: "other",
      facts: [{ id: "equipment-1", name: "equipment.1", value: "Immobiliser", quote: "Immobiliser fitted", page: 2 }],
    }]} />, { locale });
    expect(screen.getByRole("group", { name: locale === "en" ? "Equipment" : "אבזור" })).toHaveTextContent("Immobiliser");
    expect(screen.getByText("Immobiliser fitted")).toHaveAttribute("dir", "auto");
  });
});
