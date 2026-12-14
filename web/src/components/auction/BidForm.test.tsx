import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFormats } from "@/i18n/format";
import type { Locale } from "@/i18n/routing";
import { placeBid } from "@/lib/api/listing-browser";
import { ApiError } from "@/lib/api/request";
import type { BidPlacedOut } from "@/lib/api/types";
import { renderInApp } from "../../../test/render";
import { unverified, type BidRecovery } from "./bid-recovery";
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

interface FormProps {
  minimumBid?: number;
  bidCount?: number;
  blocked?: boolean;
  awaitingStanding?: boolean;
  returnedAmount?: number | null;
  recoverBid?: () => Promise<BidRecovery>;
  canBidAfter?: (recovery: BidRecovery) => boolean;
}

function form({
  minimumBid: minimum = minimumBid,
  bidCount = 0,
  blocked = false,
  awaitingStanding = false,
  returnedAmount = null,
  recoverBid = () => Promise.resolve(unverified("failed")),
  canBidAfter = () => false,
}: FormProps = {}) {
  return (
    <BidForm
      listingId="listing"
      minimumBid={minimum}
      bidCount={bidCount}
      blocked={blocked}
      awaitingStanding={awaitingStanding}
      returnedAmount={returnedAmount}
      onBidPlaced={vi.fn()}
      recoverBid={recoverBid}
      canBidAfter={canBidAfter}
    />
  );
}

function renderForm(locale: Locale = "en", props: FormProps = {}) {
  return renderInApp(form(props), { locale });
}

let changeProps: (change: FormProps) => void = () => {};

/** The form under a parent whose props the test changes, as live updates do. */
function LiveForm({ initial }: { initial: FormProps }) {
  const [props, setProps] = useState(initial);
  useEffect(() => {
    changeProps = (change) => setProps((current) => ({ ...current, ...change }));
  }, []);
  return form(props);
}

function renderLiveForm(initial: FormProps = {}, locale: Locale = "en") {
  renderInApp(<LiveForm initial={initial} />, { locale });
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

const CLEAR: BidRecovery = { status: "clear", viewerId: "u-buyer", listingId: "listing", bidCount: 1 };

/** A recoverBid the test answers when it chooses. */
function heldRecovery() {
  let answer: (recovery: BidRecovery) => void = () => {};
  const recoverBid = vi.fn(() => new Promise<BidRecovery>((resolve) => (answer = resolve)));
  return {
    recoverBid,
    answer: (recovery: BidRecovery) =>
      act(async () => {
        answer(recovery);
      }),
  };
}

async function confirmAndFail(error: unknown) {
  vi.mocked(placeBid).mockRejectedValue(error);
  bidWith("30000");
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await act(async () => {});
}

describe("056 Demo G2: a bid whose outcome is unknown", () => {
  it.each([
    ["no answer", new ApiError({ status: 0, code: "network_error", request_id: null })],
    ["a 502", new ApiError({ status: 502, code: "unknown", request_id: null })],
    ["a 201 that cannot be read", new SyntaxError("Unexpected end of JSON input")],
  ])("G2 lost 201 (%s): blocks, reads afresh and never posts again by itself", async (_, error) => {
    const { recoverBid } = heldRecovery();
    renderForm("en", { recoverBid });

    await confirmAndFail(error);

    expect(recoverBid).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("bid-outcome")).toHaveTextContent("Checking whether your bid went through.");
    expect(screen.getByRole("button", { name: "Bid" })).toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(placeBid).toHaveBeenCalledTimes(1);
  });

  it("clear: a fresh amount needs a fresh Confirm; nothing was resent meanwhile", async () => {
    const { recoverBid, answer } = heldRecovery();
    renderForm("en", { recoverBid, bidCount: 1, canBidAfter: (recovery) => recovery.status === "clear" });
    await confirmAndFail(new ApiError({ status: 0, code: "network_error", request_id: null }));

    await answer(CLEAR);

    expect(screen.getByTestId("bid-outcome")).toHaveTextContent("Your bid did not go through");
    expect(screen.getByRole("button", { name: "Bid" })).toBeEnabled();
    expect(amountField()).toHaveValue(30000);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(placeBid).toHaveBeenCalledTimes(1);

    vi.mocked(placeBid).mockResolvedValue(placed(30000));
    fireEvent.click(screen.getByRole("button", { name: "Bid" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(placeBid).toHaveBeenCalledTimes(1);
  });

  it("clear stops holding once the auction moves: the notice goes and the new minimum applies", async () => {
    const { recoverBid, answer } = heldRecovery();
    renderLiveForm({ recoverBid, bidCount: 1, canBidAfter: () => true });
    await confirmAndFail(new ApiError({ status: 0, code: "network_error", request_id: null }));
    await answer(CLEAR);
    expect(screen.getByTestId("bid-outcome")).toBeInTheDocument();

    act(() => changeProps({ bidCount: 2, minimumBid: 31000, canBidAfter: () => false }));

    expect(screen.queryByTestId("bid-outcome")).toBeNull();
    expect(screen.getByRole("button", { name: "Bid" })).toBeEnabled();
  });

  it("unverified: stays blocked; only Check again reads once more, and it never posts", async () => {
    const { recoverBid, answer } = heldRecovery();
    renderForm("en", { recoverBid, canBidAfter: () => true });
    await confirmAndFail(new ApiError({ status: 503, code: "unknown", request_id: null }));

    await answer(unverified("failed"));
    expect(screen.getByTestId("bid-outcome")).toHaveTextContent("We could not check whether your bid went through.");
    expect(screen.getByRole("button", { name: "Bid" })).toBeDisabled();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(recoverBid).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(recoverBid).toHaveBeenCalledTimes(2);
    await answer(CLEAR);
    expect(screen.getByRole("button", { name: "Bid" })).toBeEnabled();
    expect(placeBid).toHaveBeenCalledTimes(1);
  });

  it("leading: the bid went through; blocked until another bid moves the count", async () => {
    const { recoverBid, answer } = heldRecovery();
    renderLiveForm({ recoverBid, bidCount: 1 });
    await confirmAndFail(new ApiError({ status: 0, code: "network_error", request_id: null }));

    await answer({ ...CLEAR, status: "leading" });
    expect(screen.getByRole("button", { name: "Bid" })).toBeDisabled();
    expect(screen.queryByTestId("bid-outcome")).toBeNull();

    act(() => changeProps({ bidCount: 2, minimumBid: 31000 }));
    expect(screen.getByRole("button", { name: "Bid" })).toBeEnabled();
  });

  it("a known rejection is shown as before and starts no check", async () => {
    const { recoverBid } = heldRecovery();
    renderForm("en", { recoverBid });
    await confirmAndFail(new ApiError({ status: 409, code: "bid_too_low", request_id: "r", minimum_bid: 31000 }));
    expect(recoverBid).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("The bid is below the minimum.");
  });

  it.each(["en", "he"] as const)("the checking notice in %s", async (locale) => {
    const { recoverBid } = heldRecovery();
    renderForm(locale, { recoverBid });
    vi.mocked(placeBid).mockRejectedValue(new ApiError({ status: 0, code: "network_error", request_id: null }));
    bidWith("30000", locale);
    fireEvent.click(screen.getByRole("button", { name: LABELS[locale].confirm }));
    await act(async () => {});
    expect(screen.getByTestId("bid-outcome")).toHaveTextContent(
      locale === "en" ? "Nothing more is sent." : "שום דבר נוסף לא נשלח.",
    );
  });
});

describe("056 Demo G: a minimum that moves under the person", () => {
  it("G2: the minimum rises past the amount being confirmed: the dialog closes and Outbid offers the new minimum", () => {
    renderLiveForm();
    bidWith("22000");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    act(() => changeProps({ minimumBid: 22500, bidCount: 1 }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("bid-outbid")).toHaveTextContent("Outbid · Next bid ₪22,500");
    // The prefilled minimum was never typed over, so it follows the new minimum.
    expect(amountField()).toHaveValue(22500);
    expect(placeBid).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Review the new minimum" }));
    const dialog = screen.getByRole("dialog", { name: "Confirm your bid of" });
    expect(dialog).toHaveAccessibleDescription(/22,500/);
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("a minimum that still sits under the amount being confirmed leaves the dialog alone", () => {
    renderLiveForm();
    bidWith("30000");
    act(() => changeProps({ minimumBid: 22500, bidCount: 1 }));
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/30,000/);
    expect(screen.queryByTestId("bid-outbid")).toBeNull();
  });

  it("a typed amount the minimum overtakes is kept, with the Outbid cue", () => {
    renderLiveForm();
    fireEvent.change(amountField(), { target: { value: "23000" } });
    act(() => changeProps({ minimumBid: 23500, bidCount: 1 }));
    expect(amountField()).toHaveValue(23000);
    expect(screen.getByTestId("bid-outbid")).toHaveTextContent("₪23,500");
  });

  it("in Hebrew the cue is Hebrew and the amount reads left to right", () => {
    renderLiveForm({}, "he");
    bidWith("22000", "he");
    act(() => changeProps({ minimumBid: 22500, bidCount: 1 }));
    const cue = screen.getByTestId("bid-outbid");
    expect(cue).toHaveTextContent("עקפו אותך · ההצעה הבאה");
    expect(within(cue).getByText(/22,500/)).toHaveAttribute("dir", "ltr");
  });

  it("G1 own echo: the stream moving the minimum while Confirm is in flight is not an Outbid", async () => {
    let answer: (value: BidPlacedOut) => void = () => {};
    vi.mocked(placeBid).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderLiveForm();
    bidWith("22000");
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    act(() => changeProps({ minimumBid: 22500, bidCount: 1 }));
    await act(async () => answer({ ...placed(22000), bid_count: 1 }));

    expect(screen.queryByTestId("bid-outbid")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Your bid of ₪22,000 is the highest.");
  });

  it("no stale claim: once another bid moves the count, 'is the highest' is hidden and keeps its place", async () => {
    vi.mocked(placeBid).mockResolvedValue({ ...placed(30000), bid_count: 1 });
    renderLiveForm({ bidCount: 0 });
    bidWith("30000");
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await act(async () => {});
    act(() => changeProps({ bidCount: 1, minimumBid: 30500 }));
    const claim = screen.getByTestId("bid-placed");
    expect(claim).toHaveTextContent("is the highest");
    expect(claim).not.toHaveClass("invisible");
    expect(claim).not.toHaveAttribute("aria-hidden");

    act(() => changeProps({ bidCount: 2, minimumBid: 31000 }));
    // Neither seen nor read out; still laid out, so the history under it does not move up.
    expect(screen.getByTestId("bid-placed")).toBe(claim);
    expect(claim).toHaveClass("invisible");
    expect(claim).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("status", { name: /is the highest/ })).toBeNull();
  });
});

describe("056 Demo G: blocked by the bar", () => {
  it("blocked keeps the typed amount, disables Bid and closes an open dialog without sending", () => {
    renderLiveForm();
    bidWith("30000");
    act(() => changeProps({ blocked: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Bid" })).toBeDisabled();
    expect(amountField()).toHaveValue(30000);
    fireEvent.submit(amountField().form!);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(placeBid).not.toHaveBeenCalled();
  });
});

describe("056 Demo B with G: the bid back from sign-in", () => {
  it("an amount returned after the form is showing fills it for review; it is never sent by itself", () => {
    renderLiveForm();
    act(() => changeProps({ returnedAmount: 40000 }));
    expect(amountField()).toHaveValue(40000);
    expect(screen.getByTestId("returned-bid")).toHaveTextContent("Nothing has been sent.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("B3: the minimum moved during sign-in: the returned amount stays and needs a fresh confirmation", () => {
    renderLiveForm({ returnedAmount: 21000 });
    expect(screen.getByTestId("returned-bid")).toHaveTextContent(
      "The minimum bid is now ₪22,000. You chose ₪21,000 before signing in. Check the amount before you bid.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Bid" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(englishMessage);
    expect(placeBid).not.toHaveBeenCalled();
  });
});

describe("056 Demo G: the viewer's standing is still being read", () => {
  it("Bid is off and nothing is sent until the standing arrives", () => {
    renderLiveForm({ awaitingStanding: true });
    expect(screen.getByRole("button", { name: "Bid" })).toBeDisabled();
    fireEvent.submit(amountField().closest("form")!);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => changeProps({ awaitingStanding: false }));
    expect(screen.getByRole("button", { name: "Bid" })).toBeEnabled();
  });

  it("an open review stays open with Confirm off, then sends once on a fresh Confirm", async () => {
    vi.mocked(placeBid).mockResolvedValue(placed(30_000));
    renderLiveForm();
    bidWith("30000");
    act(() => changeProps({ awaitingStanding: true }));
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(placeBid).not.toHaveBeenCalled();

    act(() => changeProps({ awaitingStanding: false }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await act(async () => {});
    expect(placeBid).toHaveBeenCalledTimes(1);
    expect(placeBid).toHaveBeenCalledWith("listing", 30_000);
  });
});
