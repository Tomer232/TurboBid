import { screen } from "@testing-library/react";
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
