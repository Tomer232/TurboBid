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

it.each([
  { locale: "en", group: "Insurance period", claims: "Claims periods", labels: ["Coverage start", "Coverage end"] },
  { locale: "he", group: "תקופת ביטוח", claims: "תקופות ביטוח ותביעות", labels: ["תחילת ביטוח", "סיום ביטוח"] },
] as const)("042 AC-8, WB-1: the policy period has its own group after the claims in $locale", ({ locale, group, claims, labels }) => {
  renderInApp(<GroupedDocumentFacts facts={[
    { id: "to", name: "policy_period.to", value: "2027-07-31", quote: null, page: 1 },
    { id: "from", name: "policy_period.from", value: "2026-08-01", quote: null, page: 1 },
    { id: "period", name: "claims_period.1.claims_count", value: 0, quote: null, page: 1 },
  ]} />, { locale });
  const policyGroup = screen.getByRole("group", { name: group });
  for (const label of labels) expect(within(policyGroup).getByText(label, { exact: true })).toBeVisible();
  expect(policyGroup).toHaveTextContent("2026");
  expect(policyGroup).toHaveTextContent("2027");
  expect(screen.getAllByRole("group").map((element) => element.getAttribute("aria-label"))).toEqual([claims, group]);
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
