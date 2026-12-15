import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FindFilters, FindOut } from "@/lib/api/types";
import { FIND_LIMITS } from "@/lib/question-text";
import { asCard, endingSoonListing, findAnswer } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { HomeSearch } from "./HomeSearch";

const NOW = Date.parse("2026-12-06T10:00:00Z");
const FIND_PATH = "/api/listing/listings/find";
const BROWSING = "the browsing view";

function answerWith(overrides: Partial<FindOut>, language: FindOut["language"] = "en"): FindOut {
  return { ...findAnswer(NOW, language), ...overrides };
}

function stubFetch(response: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
}

function renderHome(locale: "he" | "en" = "en") {
  return renderInApp(
    <HomeSearch>
      <p>{BROWSING}</p>
    </HomeSearch>,
    { locale },
  );
}

function bar(): HTMLInputElement {
  return document.querySelector("#chat-bar input")!;
}

async function find(text: string) {
  await userEvent.type(bar(), `${text}{Enter}`);
}

const RIGHT_TO_LEFT_MARK = /‏/g;

/** The chips' text, without the right-to-left marks and non-breaking space Intl puts in a
 * Hebrew price. */
function chipTexts(): string[] {
  return [...document.querySelectorAll("[data-filter]")].map((chip) =>
    (chip.textContent ?? "").replace(RIGHT_TO_LEFT_MARK, "").replace(/\s/g, " "),
  );
}

describe("CB-7: temporary composer errors", () => {
  afterEach(() => { vi.useRealTimers(); });

  it.each(["en", "he"] as const)("restarts five seconds for an identical failure in %s and keeps edits", async (locale) => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "r-2" }),
    );
    renderHome(locale);
    fireEvent.change(bar(), { target: { value: "sports car" } });
    const form = bar().closest("form")!;
    await act(async () => fireEvent.submit(form));
    const card = screen.getByRole("alert").closest('[data-slot="card"]')!;
    expect(card.querySelector('[data-slot="alert"]')).toBeNull();
    expect(card.querySelector("svg.lucide-circle-alert")).toHaveAttribute("aria-hidden", "true");
    act(() => vi.advanceTimersByTime(4000));
    await act(async () => fireEvent.submit(form));
    act(() => vi.advanceTimersByTime(4999));
    fireEvent.change(bar(), { target: { value: "new draft" } });
    expect(screen.getByRole("alert")).toBeVisible();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(bar()).toHaveValue("new draft");
  });

  it("cancels the timer on close and unmount", () => {
    vi.useFakeTimers();
    const { unmount } = renderHome();
    // Over the limit: a temporary error that sends nothing.
    fireEvent.change(bar(), { target: { value: "x".repeat(FIND_LIMITS.max + 1) } });
    const form = bar().closest("form")!;
    const initial = vi.getTimerCount();
    fireEvent.submit(form);
    expect(vi.getTimerCount()).toBe(initial + 1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(vi.getTimerCount()).toBe(initial);
    fireEvent.submit(form);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the chat bar on home (CB-2, CB-4 to CB-8)", () => {
  it("AC-5, as spec 024 SW-1 amends it: one text input, the attach and camera icons, and Find, in English", () => {
    renderHome();
    const form = document.querySelector<HTMLFormElement>("#chat-bar")!;
    expect(form.querySelectorAll('input[type="text"]')).toHaveLength(1);
    expect([...form.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Attach a photo of the plate or the vehicle licence",
      "Take a photo",
      "Find",
    ]);
    expect(screen.getByLabelText("Describe the car you need")).toHaveAttribute("placeholder", "Type your search here");
    expect(form.querySelector('input[capture="environment"]')).toHaveAttribute("accept", "image/jpeg,image/png");
  });

  it("AC-5: and in Hebrew", () => {
    renderHome("he");
    expect(screen.getByLabelText("תיאור הרכב שמחפשים")).toHaveAttribute("placeholder", "איזה רכב מחפשים?");
    const form = within(document.querySelector<HTMLFormElement>("#chat-bar")!);
    expect(form.getByRole("button", { name: "חיפוש" })).toHaveAttribute("type", "submit");
    expect(form.getByRole("button", { name: "צירוף תמונה של לוחית הרישוי או של רישיון הרכב" })).toBeVisible();
    expect(form.getByRole("button", { name: "צילום תמונה" })).toBeInTheDocument();
  });

  it("CB-8: never takes focus on load, and the skip link points at it", () => {
    renderHome();
    expect(bar()).not.toHaveFocus();
    expect(screen.getByRole("link", { name: "Skip to the search bar" })).toHaveAttribute("href", "#chat-bar");
  });

  it("065A A1: an empty text is not sent and changes nothing", async () => {
    const fetch = stubFetch(jsonResponse(200, findAnswer(NOW, "en")));
    renderHome();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Find" })));
    await userEvent.type(bar(), "   {Enter}");

    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("AC-7 (CB-6): a pending request disables the button and shows the loading line", async () => {
    let answer!: (response: Response) => void;
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderHome();
    await find("family car");

    expect(screen.getByRole("status")).toHaveTextContent("Looking for cars that match");
    expect(screen.getByRole("button", { name: "Find" })).toBeDisabled();
    expect(bar()).toHaveValue("");
    await userEvent.type(bar(), "new draft");
    await act(async () => answer(jsonResponse(200, findAnswer(NOW, "en"))));
    expect(screen.getByRole("status")).toHaveTextContent("");
    expect(bar()).toHaveValue("new draft");
  });

  it("AC-7 (CB-7): a 429 shows the minutes to wait and keeps the text; the card closes", async () => {
    stubFetch(
      new Response(JSON.stringify({ status: 429, code: "rate_limited", request_id: "r-1" }), {
        status: 429,
        headers: { "Content-Type": "application/problem+json", "Retry-After": "1500" },
      }),
    );
    renderHome();
    await find("family car");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "You have searched many times in the last hour. Try again in 25 minutes.",
    );
    expect(bar()).toHaveValue("family car");
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Close" })));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("CB-7: a 503 says to try again later, with no error code", async () => {
    stubFetch(jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "r-2" }));
    renderHome("he");
    await find("רכב משפחתי");

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("החיפוש לפי תיאור לא זמין כרגע. אפשר לנסות שוב מאוחר יותר.");
    expect(alert).not.toHaveTextContent("503");
    expect(bar()).toHaveValue("רכב משפחתי");
  });
});

describe("home after a search (HM-13 to HM-18)", () => {
  it("AC-14 (HM-13): Find sends the text; the results replace the browsing view; the composer clears", async () => {
    const fetch = stubFetch(jsonResponse(200, findAnswer(NOW, "en")));
    renderHome();
    await find("family car, automatic");

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(FIND_PATH);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ text: "family car, automatic" });
    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(bar()).toHaveValue("");
  });

  it("AC-14 (HM-14, HM-16): the chips, the heading with the count and each result's why line", async () => {
    stubFetch(jsonResponse(200, findAnswer(NOW, "en")));
    renderHome();
    await find("family car");

    expect(screen.getByText("What we searched for")).toBeInTheDocument();
    expect(chipTexts()).toEqual(["Up to ₪100,000", "Sedan or Hatchback", "Automatic", "No red checks"]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("2 matching live cars returned, best first");
    const results = screen.getByRole("list", { name: "2 matching live cars returned, best first" });
    const cards = within(results).getAllByRole("article");
    expect(cards.map((card) => within(card).getByRole("heading").textContent)).toEqual(["Mazda 3 Sport 2019", "Toyota Corolla 2021"]);
    expect(cards[0]).toHaveTextContent("₪72,500 · Hatchback · Automatic · No red check");
  });

  it("FC-4: a Hebrew request's why line is Hebrew and right to left on the English page", async () => {
    stubFetch(jsonResponse(200, findAnswer(NOW, "he")));
    renderHome();
    await find("רכב משפחתי");

    const why = screen.getByText("72,500 ₪ · האצ'בק · אוטומטית · בלי בדיקה אדומה");
    expect(why).toHaveAttribute("lang", "he");
    expect(why).toHaveAttribute("dir", "rtl");
  });

  it("AC-14: Back to all auctions restores the browsing view and empties the bar", async () => {
    stubFetch(jsonResponse(200, findAnswer(NOW, "en")));
    renderHome();
    await find("family car");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Back to all auctions" })));

    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(bar()).toHaveValue("");
    expect(document.querySelector("[data-filter]")).toBeNull();
  });

  it("AC-15 (HM-15): removing one of two chips lists the live cars for the other one", async () => {
    const filters: FindFilters = { max_price: 100000, gearbox: "automatic" };
    const fetch = stubFetch(jsonResponse(200, answerWith({ filters })));
    renderHome();
    await find("two filters");
    fetch.mockResolvedValue(jsonResponse(200, { items: [asCard(endingSoonListing(NOW))], page: 1, page_size: 12, total: 1 }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove filter Up to ₪100,000" })));

    const [url] = fetch.mock.calls[1];
    const query = new URL(String(url), "http://x").searchParams;
    expect(Object.fromEntries(query)).toEqual({ sort: "rank", gearbox: "automatic", page: "1", page_size: "12" });
    expect(chipTexts()).toEqual(["Automatic"]);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("1 live car");
    expect(screen.getByRole("article")).not.toHaveTextContent("No red check");
  });

  it("AC-15: removing the last chip is Back to all auctions", async () => {
    stubFetch(jsonResponse(200, answerWith({ filters: { gearbox: "automatic" } })));
    renderHome();
    await find("automatic");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove filter Automatic" })));

    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(bar()).toHaveValue("");
  });

  it("AC-16 (HM-17): no match shows the chips and the no-match sentence", async () => {
    stubFetch(jsonResponse(200, answerWith({ results: [] })));
    renderHome();
    await find("a red convertible");

    expect(screen.getByText("No live car matches this right now.")).toBeInTheDocument();
    expect(chipTexts()).toHaveLength(4);
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("AC-10 of 015: on the Hebrew page the chips are Hebrew, even for an English request", async () => {
    stubFetch(jsonResponse(200, findAnswer(NOW, "en")));
    renderHome("he");
    await find("family car");

    expect(chipTexts()).toEqual(["עד 100,000 ₪", "סדאן או האצ'בק", "אוטומטית", "בלי בדיקה אדומה"]);
  });

  it.each([
    ["en", 1, "First hand", "Remove filter First hand"],
    ["en", 2, "Up to 2 owners", "Remove filter Up to 2 owners"],
    ["he", 1, "יד ראשונה", "הסרת הסינון יד ראשונה"],
    ["he", 2, "עד יד 2", "הסרת הסינון עד יד 2"],
  ] as const)("Spec 038 AC-5 (OC-6): the %s chip for %i is removable", async (locale, count, label, removeLabel) => {
    stubFetch(jsonResponse(200, answerWith({ filters: { max_owners: count } })));
    renderHome(locale);
    await find("owners");

    expect(chipTexts()).toEqual([label]);
    const chip = screen.getByText(label).closest("li")!;
    expect(within(chip).getByRole("button", { name: removeLabel })).toBeVisible();
  });

  it.each([
    ["en", 1, "Remove filter First hand"],
    ["en", 2, "Remove filter Up to 2 owners"],
    ["he", 1, "הסרת הסינון יד ראשונה"],
    ["he", 2, "הסרת הסינון עד יד 2"],
  ] as const)("Spec 039 AC-2 (PF-3): removing the sole owner chip in %s for %i clears the filter", async (locale, count, removeLabel) => {
    stubFetch(jsonResponse(200, answerWith({ filters: { max_owners: count } })));
    renderHome(locale);
    await find("owners");
    await userEvent.click(screen.getByRole("button", { name: removeLabel }));

    expect(chipTexts()).toEqual([]);
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(bar()).toHaveValue("");
  });

  it("OC-6, HM-15: removing the owner chip drops the owner limit from the list query", async () => {
    const filters: FindFilters = { max_owners: 2, gearbox: "automatic" };
    const fetch = stubFetch(jsonResponse(200, answerWith({ filters })));
    renderHome();
    await find("automatic, up to 2 owners");
    fetch.mockResolvedValue(jsonResponse(200, { items: [], page: 1, page_size: 12, total: 0 }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove filter Up to 2 owners" })));

    const [url] = fetch.mock.calls[1];
    const query = new URL(String(url), "http://x").searchParams;
    expect(Object.fromEntries(query)).toEqual({ sort: "rank", gearbox: "automatic", page: "1", page_size: "12" });
    expect(chipTexts()).toEqual(["Automatic"]);
  });

  it("OC-6: removing another chip keeps the owner limit in the list query", async () => {
    const filters: FindFilters = { max_owners: 2, gearbox: "automatic" };
    const fetch = stubFetch(jsonResponse(200, answerWith({ filters })));
    renderHome();
    await find("automatic, up to 2 owners");
    fetch.mockResolvedValue(jsonResponse(200, { items: [], page: 1, page_size: 12, total: 0 }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove filter Automatic" })));

    const [url] = fetch.mock.calls[1];
    const query = new URL(String(url), "http://x").searchParams;
    expect(Object.fromEntries(query)).toEqual({ sort: "rank", max_owners: "2", page: "1", page_size: "12" });
    expect(chipTexts()).toEqual(["Up to 2 owners"]);
  });

  it("F-1: every filter has its chip; unset ones have none", async () => {
    const filters: FindFilters = { min_seller_level: 2, min_year: 2018, fuel: ["hybrid_petrol", "electric"], min_seats: 7, make: "טויוטה", green: ["seller", "car"] };
    stubFetch(jsonResponse(200, answerWith({ filters })));
    renderHome();
    await find("seven seats, hybrid or electric, from 2018");

    expect(chipTexts()).toEqual(["2018 or newer", "Hybrid, petrol or Electric", "At least 7 seats", "Make: טויוטה", "Seller disclosure 2 or higher", "Green: Seller and Car"]);
    expect(screen.getByText("טויוטה")).toHaveAttribute("dir", "auto");
  });
});

describe("Q-11, I-11, 049 §7 and 050.2: additional criteria", () => {
  it.each([
    ["en", "sports car", "up to 50,000 km", "Automatic", "under 80k"],
    ["he", "רכב ספורט", "עד 50,000 ק״מ", "אוטומטית", "עד 80 אלף"],
  ] as const)("in %s, removing a criterion keeps the others for this search and the next refinement", async (locale, sports, distance, gearbox, budget) => {
    const category = { key: "category", label: sports };
    const filters = { gearbox: "automatic" } as const;
    const fetch = stubFetch(jsonResponse(200, answerWith({
      filters, criteria: [category, { key: "max_mileage_km", label: distance }],
    }, locale)));
    renderHome(locale);
    await find(sports);
    fetch.mockResolvedValueOnce(jsonResponse(200, answerWith({ filters, criteria: [category] }, locale)));
    await userEvent.click(document.querySelector('[data-filter="max_mileage_km"] button')!);
    const kept = `${sports}, ${gearbox}`;
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({ text: kept });
    expect(chipTexts()).toEqual([gearbox, sports]);
    fetch.mockResolvedValueOnce(jsonResponse(200, answerWith({ filters, criteria: [category] }, locale)));
    await find(budget);
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toEqual({ text: `${kept}\n${budget}` });
  });

  it("shows a clarification as plain text without claiming an empty search or sending an oversized revision", async () => {
    const fetch = stubFetch(jsonResponse(200, answerWith({
      results: [], filters: {}, clarification: { question: "<b>Budget?</b>", choices: [{ label: "Budget", text: "x".repeat(501) }] },
    })));
    renderHome();
    await find("80?");
    expect(screen.getByText("<b>Budget?</b>")).toBeVisible();
    // G-13: the question back is the agent's lilac answer, its choice inside it.
    const answer = screen.getByText("<b>Budget?</b>").closest("[data-agent-answer]")!;
    expect(answer).toHaveClass("bg-agent");
    expect(within(answer as HTMLElement).getByRole("button", { name: "Budget" })).toBeVisible();
    expect(screen.queryByText("No live car matches this right now.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Budget" }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("This is too long.");
  });
});

describe("053 CB-7, Q-11: buyer drafts and matching requests", () => {
  it("clears on Find and leaves a newer draft alone when the request fails", async () => {
    let answer!: (response: Response) => void;
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderHome();
    await userEvent.type(bar(), "sports car");
    await userEvent.click(screen.getByRole("button", { name: "Find" }));
    expect(bar()).toHaveValue("");
    await userEvent.type(bar(), "new draft");
    await act(async () => answer(jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "offline" })));
    expect(screen.getByRole("alert")).toBeVisible();
    expect(bar()).toHaveValue("new draft");
  });

  it("keeps a late answer out of a reset search", async () => {
    const fetch = stubFetch(jsonResponse(200, findAnswer(NOW, "en")));
    renderHome();
    await find("sports car");
    let answer!: (response: Response) => void;
    fetch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await find("under 80k");
    await userEvent.click(screen.getByRole("button", { name: "Back to all auctions" }));
    await act(async () => answer(jsonResponse(200, findAnswer(NOW, "en"))));
    expect(screen.getByText(BROWSING)).toBeVisible();
    fetch.mockResolvedValueOnce(jsonResponse(200, findAnswer(NOW, "en")));
    await find("German");
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toEqual({ text: "German" });
  });

  it("preserves an invalid combined refinement without sending it", async () => {
    const fetch = stubFetch(jsonResponse(200, findAnswer(NOW, "en")));
    renderHome();
    fireEvent.change(bar(), { target: { value: "x".repeat(499) } });
    await act(async () => fireEvent.submit(bar().closest("form")!));
    await find("German");
    expect(bar()).toHaveValue("German");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("This is too long.");
  });

  // 063C (C3): a typed reply answers the question with its words, as a choice would; the
  // question's own choices are how to drop the part it asked about.
  it("continues a question's words in a typed reply and starts fresh after a separate empty search", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, findAnswer(NOW, "en")));
    renderHome();
    await find("sports car");
    fetch.mockResolvedValueOnce(jsonResponse(200, answerWith({
      clarification: { question: "Which colour?", choices: [] }, results: [],
    })));
    await find("unavailable paint");
    await find("German");
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toEqual({ text: "sports car\nunavailable paint\nGerman" });
    fetch.mockResolvedValueOnce(jsonResponse(200, answerWith({ results: [] })));
    fireEvent.change(bar(), { target: { value: "I need a different car with seven seats" } });
    await act(async () => fireEvent.submit(bar().closest("form")!));
    await find("automatic");
    expect(JSON.parse(String(fetch.mock.calls[4][1]?.body))).toEqual({ text: "automatic" });
  });

  it.each([
    ["en", "German brand", "red exterior", "No red checks"],
    ["he", "מותג גרמני", "צבע אדום", "בלי בדיקה אדומה"],
  ] as const)("keeps the %s brand and warning exclusion when removing paint", async (locale, brand, paint, checks) => {
    const origin = { key: "brand_origin", label: brand };
    const filters = { no_red: true };
    const fetch = stubFetch(jsonResponse(200, answerWith({
      filters, criteria: [origin, { key: "exterior_color", label: paint }],
    }, locale)));
    renderHome(locale);
    await find(`${brand} ${paint}`);
    expect(chipTexts()).toEqual([checks, brand, paint]);
    fetch.mockResolvedValueOnce(jsonResponse(200, answerWith({ filters, criteria: [origin] }, locale)));
    await userEvent.click(document.querySelector('[data-filter="exterior_color"] button')!);
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({ text: `${brand}, ${checks}` });
    expect(chipTexts()).toEqual([checks, brand]);
  });
});
