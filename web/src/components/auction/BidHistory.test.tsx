import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BidOut } from "@/lib/api/types";
import { renderInApp } from "../../../test/render";
import { BidHistory } from "./BidHistory";

const BID: BidOut = {
  id: "b0000000-0000-4000-8000-000000000001",
  amount: 65000,
  created_at: "2026-12-05T15:09:00Z",
  bidder: { display_name: "יוסי" },
};

describe("bid history (B-6, I-4.a, I-5.a)", () => {
  it("a Hebrew row shows the bid time as a numeric date-time inside its dir=ltr element", () => {
    renderInApp(<BidHistory bids={[BID]} />, { locale: "he" });
    const row = screen.getAllByRole("row")[1];
    expect(within(row).getByText("5.12.2026, 17:09")).toHaveAttribute("dir", "ltr");
  });
});
