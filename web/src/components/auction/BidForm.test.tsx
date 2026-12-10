import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFormats } from "@/i18n/format";
import type { Locale } from "@/i18n/routing";
import { placeBid } from "@/lib/api/listing-browser";
import { ApiError } from "@/lib/api/request";
import type { BidPlacedOut } from "@/lib/api/types";
import { renderInApp } from "../../../test/render";
import { BidForm } from "./BidForm";

vi.mock("@/lib/api/listing-browser", () => ({ placeBid: vi.fn() }));

const minimumBid = 22000;
const englishMessage = `The minimum bid is ${createFormats("en").price(minimumBid)}.`;
const hebrewMessage = `ההצעה המינימלית היא ${createFormats("he").price(minimumBid)}.`;

const LABELS = {
  en: { bid: "Bid", title: "Confirm your bid of", confirm: "Confirm", edit: "Edit" },
  he: { bid: "הגשת הצעה", title: "אישור הצעה על סך", confirm: "אישור", edit: "עריכה" },
} as const;

const MAXIMUM_MESSAGE = {
  en: `The maximum bid is ${createFormats("en").price(5_000_000)}.`,
  he: `ההצעה המקסימלית היא ${createFormats("he").price(5_000_000)}.`,
} as const;

function placed(amount: number): BidPlacedOut {
  return {
    id: "bid-1",
    amount,
    current_price: amount,
    bid_count: 1,
    minimum_bid: amount + 500,
  };
}

function renderForm(locale: Locale = "en") {
  renderInApp(<BidForm listingId="listing" minimumBid={minimumBid} onBidPlaced={vi.fn()} />, { locale });
}

function amountField(): HTMLInputElement {
  return screen.getByRole("spinbutton");
}

/** Types an amount and presses Bid. */
function bidWith(amount: string, locale: Locale = "en") {
  fireEvent.change(amountField(), { target: { value: amount } });
  fireEvent.click(screen.getByRole("button", { name: LABELS[locale].bid }));
}

beforeEach(() => {
  vi.mocked(placeBid).mockReset();
});

it.each([
  { invalidBid: "a below-minimum bid", locale: "en", amount: "21000", message: englishMessage },
  { invalidBid: "a below-minimum bid", locale: "he", amount: "21000", message: hebrewMessage },
  { invalidBid: "an empty bid", locale: "en", amount: "", message: englishMessage },
  { invalidBid: "a fractional bid", locale: "en", amount: "22000.5", message: englishMessage },
] as const)("B-6: shows the minimum for $invalidBid in $locale without placing a bid", ({ locale, amount, message }) => {
  renderForm(locale);

  bidWith(amount, locale);

  expect(placeBid).not.toHaveBeenCalled();
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe(message);
  expect(within(alert).getByText(/22,000/)).toHaveAttribute("dir", "ltr");
});

describe("spec 044: the prefilled amount (B-15)", () => {
  it("AC-6 / PF-1: focusing the prefilled field selects it, so typing replaces the minimum", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(amountField());
    await user.keyboard("30000");

    expect(amountField()).toHaveValue(30000);
  });

  it("PF-1: Tab into the field selects it too", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.tab();
    await user.keyboard("30000");

    expect(amountField()).toHaveFocus();
    expect(amountField()).toHaveValue(30000);
  });
});

describe("spec 044: the maximum bid (B-13)", () => {
  it.each(["en", "he"] as const)("AC-7 / BC-5: 6,000,000 shows the maximum in %s, with no dialog and no request", (locale) => {
    renderForm(locale);

    bidWith("6000000", locale);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe(MAXIMUM_MESSAGE[locale]);
    expect(within(alert).getByText(/5,000,000/)).toHaveAttribute("dir", "ltr");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(placeBid).not.toHaveBeenCalled();
  });
});

describe("spec 044: confirm before placing (B-14)", () => {
  it.each(["en", "he"] as const)("AC-8 / CF-1, CF-2: a valid amount opens the confirm dialog in %s and sends nothing", (locale) => {
    renderForm(locale);

    bidWith("30000", locale);

    const dialog = screen.getByRole("dialog", { name: LABELS[locale].title });
    const price = createFormats(locale).price(30000);
    expect(dialog.querySelector('span[dir="ltr"]')?.textContent).toBe(price);
    expect(dialog).toHaveAccessibleDescription(/30,000/);
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("AC-12 / CF-4: on open, focus is on Edit, not Confirm", () => {
    renderForm();

    bidWith("30000");

    expect(screen.getByRole("button", { name: "Edit" })).toHaveFocus();
  });

  it("AC-9 / CF-3: Edit closes the dialog, sends nothing and hands back the typed amount", async () => {
    const user = userEvent.setup();
    renderForm();
    bidWith("30000");

    await user.click(screen.getByRole("button", { name: "Edit" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(placeBid).not.toHaveBeenCalled();
    expect(amountField()).toHaveValue(30000);
    expect(amountField()).toHaveFocus();
  });

  it("AC-9 / CF-4: Escape acts as Edit", async () => {
    const user = userEvent.setup();
    renderForm();
    bidWith("30000");

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(placeBid).not.toHaveBeenCalled();
    expect(amountField()).toHaveValue(30000);
    expect(amountField()).toHaveFocus();
  });

  it("AC-10 / CF-5: Confirm places the shown amount once, even when pressed twice", async () => {
    let answer: (value: BidPlacedOut) => void = () => {};
    vi.mocked(placeBid).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderForm();
    bidWith("30000");

    const confirm = screen.getByRole("button", { name: "Confirm" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(confirm).toBeDisabled();
    expect(confirm).toHaveTextContent("Placing bid");
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
    expect(placeBid).toHaveBeenCalledTimes(1);
    expect(placeBid).toHaveBeenCalledWith("listing", 30000);

    answer(placed(30000));
    expect(await screen.findByText(/is the highest/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Your bid of ₪30,000 is the highest.");
  });

  it("AC-11 / CF-5: bid_too_low closes the dialog, shows the problem and puts in the new minimum", async () => {
    vi.mocked(placeBid).mockRejectedValue(
      new ApiError({ status: 409, code: "bid_too_low", request_id: "r-1", minimum_bid: 31000 }),
    );
    renderForm();
    bidWith("30000");

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The bid is below the minimum.");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(amountField()).toHaveValue(31000);
  });

  it.each(["en", "he"] as const)("AC-11 / BC-6: bid_too_high from the API shows the maximum in %s", async (locale) => {
    vi.mocked(placeBid).mockRejectedValue(
      new ApiError({ status: 422, code: "bid_too_high", request_id: "r-2", maximum_bid: 5_000_000 }),
    );
    renderForm(locale);
    bidWith("30000", locale);

    fireEvent.click(screen.getByRole("button", { name: LABELS[locale].confirm }));

    expect((await screen.findByRole("alert")).textContent).toBe(MAXIMUM_MESSAGE[locale]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
