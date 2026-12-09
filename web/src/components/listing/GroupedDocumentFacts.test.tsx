import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { jobCardFacts } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { GroupedDocumentFacts } from "./GroupedDocumentFacts";

it.each([
  { locale: "en", group: "Service visits", fields: ["Date", "Odometer", "Garage", "Work", "Visit kind"], unverified: "not verified", garage: "Registered garage" },
  { locale: "he", group: "ביקורים במוסך", fields: ["תאריך", "קילומטראז׳", "מוסך", "עבודה", "סוג הביקור"], unverified: "לא אומת", garage: "מוסך מורשה" },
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
