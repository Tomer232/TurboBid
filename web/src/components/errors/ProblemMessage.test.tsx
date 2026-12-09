import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { renderInApp } from "../../../test/render";
import { ProblemMessage } from "./ProblemMessage";

it.each([
  { locale: "en", expected: "A PDF document has at most 17 pages." },
  { locale: "he", expected: "במסמך PDF יכולים להיות עד 17 עמודים." },
] as const)("TB-12 and I-6: the upload error uses the API's page limit in $locale", ({ locale, expected }) => {
  renderInApp(<ProblemMessage problem={{ code: "too_many_pages", status: 422, request_id: null, max_pages: 17 }} />, { locale });
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent(expected);
  expect(within(alert).getByText("17")).toHaveAttribute("dir", "ltr");
});
