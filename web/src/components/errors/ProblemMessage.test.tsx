import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderInApp } from "../../../test/render";
import { ProblemMessage } from "./ProblemMessage";

describe("API errors (UI-5)", () => {
  it("shows a known code's sentence from the catalogue", () => {
    renderInApp(<ProblemMessage problem={{ status: 409, code: "auction_closed", request_id: "r-1" }} />);
    expect(screen.getByRole("alert")).toHaveTextContent("This auction is no longer taking bids.");
    expect(screen.queryByText(/r-1/)).not.toBeInTheDocument();
  });

  it("AC-15: shows the generic sentence and the request id for an unknown code", () => {
    renderInApp(
      <ProblemMessage problem={{ status: 500, code: "brand_new_code", request_id: "req-7f3a" }} />,
      { locale: "he" },
    );
    expect(screen.getByRole("alert")).toHaveTextContent("משהו השתבש. מספר אסמכתה: req-7f3a");
    expect(screen.getByText("req-7f3a")).toHaveAttribute("dir", "ltr");
  });
});

it.each([
  { locale: "en", expected: "A PDF document has at most 17 pages." },
  { locale: "he", expected: "במסמך PDF יכולים להיות עד 17 עמודים." },
] as const)("TB-12 and I-6: the upload error uses the API's page limit in $locale", ({ locale, expected }) => {
  renderInApp(<ProblemMessage problem={{ code: "too_many_pages", status: 422, request_id: null, max_pages: 17 }} />, { locale });
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent(expected);
  expect(within(alert).getByText("17")).toHaveAttribute("dir", "ltr");
});
