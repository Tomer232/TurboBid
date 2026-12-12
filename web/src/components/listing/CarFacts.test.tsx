import { fireEvent, screen } from "@testing-library/react";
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
      "Mileage: 86,400 km (confirmed by odometer photo)",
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

  it.each([
    ["en", "stated by the seller"],
    ["he", "לפי המוכר"],
  ] as const)("052 C-8: manual mileage stays seller-reported in %s", (locale, label) => {
    renderInApp(<CarFacts listing={{ ...listing, mileage_label: "seller_reported" }} />, { locale });
    expect(screen.getByText(`(${label})`, { exact: false })).toBeInTheDocument();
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

  it("043 GD-5: a buyer's listing has no VIN, so no VIN row", () => {
    const car = Object.fromEntries(Object.entries(listing.car).filter(([name]) => name !== "vin")) as typeof listing.car;
    renderInApp(<CarFacts listing={{ ...listing, car }} />);
    const labels = specRows("details dl > div").map((row) => row.split(":")[0]);
    expect(labels).toEqual(["Registered manufacturer", "Registered model", "Registry model code", "Plate"]);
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
    expect(screen.getByText("(אומת בתמונת מד הקילומטרים)", { exact: false })).toBeInTheDocument();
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

/** The button of a document row, found by the start of its name. */
function documentRow(name: RegExp): HTMLElement {
  return screen.getByRole("button", { name });
}

function openSection(name: RegExp = /^Facts verified in documents/) {
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("the documents on the listing page (W-2)", () => {
  it("shows each verified document fact with its value, quote and page, never a file name", () => {
    renderInApp(<DocumentFacts documents={listing.documents} />);
    openSection();
    fireEvent.click(documentRow(/^Insurance claims report/));
    expect(screen.getByText("Damage type")).toBeInTheDocument();
    expect(screen.getByText("Partial damage")).toBeInTheDocument();
    fireEvent.click(documentRow(/^Inspection report/));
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
    openSection(locale === "en" ? /^Facts verified in documents/ : /^עובדות שאומתו במסמכים/);
    fireEvent.click(documentRow(locale === "en" ? /^Other document/ : /^מסמך אחר/));
    expect(screen.getByRole("group", { name: locale === "en" ? "Equipment" : "אבזור" })).toHaveTextContent("Immobiliser");
    expect(screen.getByText("Immobiliser fitted")).toHaveAttribute("dir", "auto");
  });
});

describe("the evidence section holds what the payload holds (spec 047 SC-11)", () => {
  it("AC-10: one car document renders one row", () => {
    const invoice = { ...listing.documents[0], id: "invoice", document_type: "garage_invoice" as const };
    renderInApp(<DocumentFacts documents={[invoice]} />);
    expect(screen.getByRole("button", { name: /^Facts verified in documents/ })).toHaveTextContent("1 document");
    openSection();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(documentRow(/^Garage invoice/)).toBeInTheDocument();
  });

  it("AC-10: no document renders as a listing without documents, with no placeholder row", () => {
    renderInApp(<DocumentFacts documents={[]} />);
    expect(screen.getByRole("button", { name: /^Facts verified in documents/ })).toHaveTextContent("0 documents");
    openSection();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByText("No documents were read for this listing.")).toBeInTheDocument();
  });
});

describe("the documents section, collapsed (spec 046 RV-8)", () => {
  it("AC-7: on load, one bar with the title, the document count and no facts", () => {
    renderInApp(<DocumentFacts documents={listing.documents} />);
    const section = screen.getByRole("button", { name: /^Facts verified in documents/ });
    expect(section).toHaveAttribute("aria-expanded", "false");
    expect(section).toHaveTextContent("3 documents");
    expect(screen.queryByRole("button", { name: /^Insurance claims report/ })).toBeNull();
    expect(screen.queryByText("Damage type")).toBeNull();
  });

  it("AC-7: opened, one row per document; opening a row shows its facts; opening another closes the first", () => {
    renderInApp(<DocumentFacts documents={listing.documents} />);
    openSection();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    const claims = documentRow(/^Insurance claims report/);
    const inspection = documentRow(/^Inspection report/);
    expect(screen.queryByText("Damage type")).toBeNull();

    fireEvent.click(claims);
    expect(claims).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Damage type")).toBeInTheDocument();

    fireEvent.click(inspection);
    expect(claims).toHaveAttribute("aria-expanded", "false");
    expect(inspection).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("Damage type")).toBeNull();
    expect(screen.getByText("Brakes")).toBeInTheDocument();
  });

  it("RV-8.b: an open row is a box of at most 150px that scrolls inside and can be focused", () => {
    renderInApp(<DocumentFacts documents={listing.documents} />);
    openSection();
    fireEvent.click(documentRow(/^Insurance claims report/));
    const facts = document.getElementById(documentRow(/^Insurance claims report/).getAttribute("aria-controls")!)!;
    expect(facts).toHaveClass("max-h-[150px]", "overflow-y-auto");
    expect(facts).toHaveAttribute("tabindex", "0");
  });

  it.each([
    ["en", "Insurance claims report", "1 claim · Issued 15/11/2026"],
    ["he", "דוח תביעות ביטוח", "תביעה אחת · הופק ב-15.11.2026"],
  ] as const)("RV-8.d: in %s, a claims report sums up as its claim count and issue date", (locale, name, summary) => {
    renderInApp(<DocumentFacts documents={listing.documents} />, { locale });
    openSection(locale === "en" ? /^Facts verified in documents/ : /^עובדות שאומתו במסמכים/);
    expect(screen.getByRole("button", { name: new RegExp(`^${name}`) })).toHaveTextContent(`${name}${summary}`);
  });

  it("RV-8.d: a licence sums up as its colour and use, a garage invoice as its visit, a policy as its end", () => {
    const base = listing.documents[0];
    renderInApp(<DocumentFacts documents={[
      { ...base, id: "licence", facts: [
        { id: "c", name: "colour", value: "White", quote: "White", page: 1 },
        { id: "u", name: "use", value: "private", quote: "Private", page: 1 },
      ] },
      { ...base, id: "invoice", document_type: "garage_invoice", facts: [
        { id: "d", name: "service_visit.1.date", value: "2025-07-31", quote: "31/07/25", page: 1 },
        { id: "o", name: "service_visit.1.odometer", value: 10043, quote: "10043", page: 1 },
        { id: "k", name: "service_visit.1.kind", value: "routine", quote: "Periodic service", page: 1 },
      ] },
      { ...base, id: "policy", document_type: "insurance_policy", facts: [
        { id: "t", name: "policy_period.to", value: "2027-07-31", quote: "31/07/2027", page: 1 },
      ] },
    ]} />);
    openSection();
    expect(documentRow(/^Vehicle licence/)).toHaveTextContent("White · Private · Issued");
    expect(documentRow(/^Garage invoice/)).toHaveTextContent("Routine service · 10,043 km · 31/07/2025 · Issued");
    expect(documentRow(/^Insurance policy/)).toHaveTextContent("Valid until 31/07/2027 · Issued");
  });
});
