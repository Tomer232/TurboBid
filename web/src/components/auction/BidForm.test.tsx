import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createFormats } from "@/i18n/format";
import { placeBid } from "@/lib/api/listing-browser";
import { renderInApp } from "../../../test/render";
import { BidForm } from "./BidForm";

vi.mock("@/lib/api/listing-browser", () => ({ placeBid: vi.fn() }));

const minimumBid = 22000;
const englishMessage = `The minimum bid is ${createFormats("en").price(minimumBid)}.`;
const hebrewMessage = `ההצעה המינימלית היא ${createFormats("he").price(minimumBid)}.`;

it.each([
  { invalidBid: "a below-minimum bid", locale: "en", amount: "21000", submit: "Confirm bid", message: englishMessage },
  { invalidBid: "a below-minimum bid", locale: "he", amount: "21000", submit: "אישור ההצעה", message: hebrewMessage },
  { invalidBid: "an empty bid", locale: "en", amount: "", submit: "Confirm bid", message: englishMessage },
  { invalidBid: "a fractional bid", locale: "en", amount: "22000.5", submit: "Confirm bid", message: englishMessage },
] as const)("B-6: shows the minimum for $invalidBid in $locale without placing a bid", ({
  locale, amount, submit, message,
}) => {
  vi.mocked(placeBid).mockClear();
  renderInApp(<BidForm listingId="listing" minimumBid={minimumBid} onBidPlaced={vi.fn()} />, { locale });

  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: amount } });
  fireEvent.click(screen.getByRole("button", { name: submit }));

  expect(placeBid).not.toHaveBeenCalled();
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe(message);
  expect(within(alert).getByText(/22,000/)).toHaveAttribute("dir", "ltr");
});
