import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { jobCardFacts } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { GroupedDocumentFacts } from "./GroupedDocumentFacts";

it.each([
  { locale: "en", group: "Service visits", fields: ["Date", "Odometer", "Garage", "Work", "Visit kind"], unverified: "not verified", garage: "Garage registered with the Ministry of Transport" },
  { locale: "he", group: "ביקורים במוסך", fields: ["תאריך", "קילומטראז׳", "מוסך", "עבודה", "סוג הביקור"], unverified: "לא אומת", garage: "מוסך רשום במשרד התחבורה" },
] as const)("AC-8, TB-9a: a job card has two visit rows in $locale", ({ locale, group, fields, unverified, garage }) => {
  const facts = jobCardFacts("job-card");
  renderInApp(<GroupedDocumentFacts facts={facts} />, { locale });
  const rows = within(screen.getByRole("group", { name: group })).getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    for (const field of fields) expect(within(row).getByText(field, { exact: true })).toBeVisible();
  }
  expect(rows[0]).toHaveTextContent(garage);
  expect(within(rows[0]).getByText("North Auto Service")).toHaveAttribute("dir", "auto");
  expect(rows[0]).not.toHaveTextContent(unverified);
  expect(rows[1]).not.toHaveTextContent(garage);
  expect(rows[1]).toHaveTextContent(`Repaired the window (${unverified})`);
});

it("TB-9a: registration still appears when the registered name is absent", () => {
  renderInApp(<GroupedDocumentFacts facts={[{
    id: "registered", name: "service_visit.1.garage_licence_number", value: "12345",
    quote: null, page: 2, garage_registered: true,
  }]} showEvidence />);
  expect(screen.getByText("Garage registered with the Ministry of Transport", { exact: true })).toBeVisible();
});

it("TB-10: a source page is separated from its value when the fact has no quote", () => {
  renderInApp(<GroupedDocumentFacts facts={[{
    id: "note", name: "note.1", value: "New tyres", quote: null, page: 2,
  }]} showEvidence />);
  expect(screen.getByText("New tyres").closest("dd")).toHaveTextContent("New tyres page 2");
  expect(screen.queryByText("New tyrespage 2")).not.toBeInTheDocument();
});
