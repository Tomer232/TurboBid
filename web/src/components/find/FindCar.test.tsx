import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { FindFilters, FindOut } from "@/lib/api/types";
import { findAnswer } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { FindCar } from "./FindCar";

const NOW = Date.parse("2026-12-06T10:00:00Z");
const FIND_PATH = "/api/listing/listings/find";

function answerWith(overrides: Partial<FindOut>, language: FindOut["language"] = "en"): FindOut {
  return { ...findAnswer(NOW, language), ...overrides };
}

function stubFind(response: Response) {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
}

async function find(text: string, label = "Describe the car you need") {
  await userEvent.type(screen.getByLabelText(label), `${text}{Enter}`);
}

const RIGHT_TO_LEFT_MARK = /‏/g;

/** The chips' text, without the right-to-left marks and non-breaking space Intl puts in a
 * Hebrew price. */
function chipTexts(): string[] {
  return [...document.querySelectorAll("[data-filter]")].map((chip) =>
    (chip.textContent ?? "").replace(RIGHT_TO_LEFT_MARK, "").replace(/\s/g, " "),
  );
}

describe("the find box (FC-1)", () => {
  it("AC-10: Enter sends the typed words to POST /listings/find", async () => {
    const fetch = stubFind(jsonResponse(200, findAnswer(NOW, "en")));
    renderInApp(<FindCar />);
    await find("family car, automatic");

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(FIND_PATH);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ text: "family car, automatic" });
    expect(screen.getByLabelText("Describe the car you need")).toHaveValue("family car, automatic");
  });

  it("FC-1: the placeholder is an example in the page's language", () => {
    renderInApp(<FindCar />, { locale: "he" });
    expect(screen.getByLabelText("תיאור הרכב שמחפשים")).toHaveAttribute(
      "placeholder",
      "רכב משפחתי, אוטומט, עד 80 אלף, בלי אדום",
    );
  });

  it("FA-1: empty words are not sent", async () => {
    const fetch = stubFind(jsonResponse(200, findAnswer(NOW, "en")));
    renderInApp(<FindCar />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Find" })));

    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText("Fill in this field.")).toBeInTheDocument();
  });

  it("FC-2: shows the loading line while waiting", async () => {
    let answer!: (response: Response) => void;
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderInApp(<FindCar />);
    await find("family car");

    expect(screen.getByRole("status")).toHaveTextContent("Looking for cars that match");
    expect(screen.getByRole("button", { name: "Find" })).toBeDisabled();
    await act(async () => answer(jsonResponse(200, findAnswer(NOW, "en"))));
    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});

describe("the chips (FC-2)", () => {
  it("AC-10: show the returned filters in the page's language, in F-1's order", async () => {
    stubFind(jsonResponse(200, findAnswer(NOW, "en")));
    renderInApp(<FindCar />);
    await find("family car, automatic, up to 100 thousand, nothing red");

    expect(chipTexts()).toEqual(["Up to ₪100,000", "Sedan or Hatchback", "Automatic", "No red checks"]);
  });

  it("AC-10: on the Hebrew page they are in Hebrew, even for an English request", async () => {
    stubFind(jsonResponse(200, findAnswer(NOW, "en")));
    renderInApp(<FindCar />, { locale: "he" });
    await find("family car", "תיאור הרכב שמחפשים");

    expect(chipTexts()).toEqual(["עד 100,000 ₪","סדאן או האצ'בק", "אוטומטית", "בלי בדיקה אדומה"]);
  });

  it("F-1: every filter has its chip; unset ones have none", async () => {
    const filters: FindFilters = {
      min_year: 2018,
      fuel: ["hybrid_petrol", "electric"],
      min_seats: 7,
      make: "טויוטה",
      green: ["history", "condition"],
    };
    stubFind(jsonResponse(200, answerWith({ filters })));
    renderInApp(<FindCar />);
    await find("seven seats, hybrid or electric, from 2018");

    expect(chipTexts()).toEqual([
      "2018 or newer",
      "Hybrid, petrol or Electric",
      "At least 7 seats",
      "Make: טויוטה",
      "Green: History and Condition",
    ]);
    expect(screen.getByText("טויוטה")).toHaveAttribute("dir", "auto");
  });
});

describe("the results (FC-2, FC-4)", () => {
  it("AC-10: up to 5 cards in the API's order, each with its why line", async () => {
    stubFind(jsonResponse(200, findAnswer(NOW, "en")));
    renderInApp(<FindCar />);
    await find("family car");

    const results = screen.getByRole("list", { name: "Best matches" });
    const cards = within(results).getAllByRole("article");
    expect(cards.map((card) => within(card).getByRole("heading").textContent)).toEqual([
      "Mazda 3 2019",
      "Toyota Corolla 2021",
    ]);
    const items = within(results).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("₪72,500 · Hatchback · Automatic · No red check");
    expect(items[1]).toHaveTextContent("₪95,000 · Sedan · Automatic · No red check");
  });

  it("FC-4: a Hebrew request's why line is Hebrew and right to left on the English page; the cards follow the page", async () => {
    stubFind(jsonResponse(200, findAnswer(NOW, "he")));
    renderInApp(<FindCar />);
    await find("רכב משפחתי");

    const why = screen.getByText("72,500 ₪ · האצ'בק · אוטומטית · בלי בדיקה אדומה");
    expect(why).toHaveAttribute("lang", "he");
    expect(why).toHaveAttribute("dir", "rtl");
    expect(screen.getAllByText("Current bid").length).toBeGreaterThan(0);
  });

  it("AC-10: no results says nothing live matches and still shows the chips", async () => {
    stubFind(jsonResponse(200, answerWith({ results: [] })));
    renderInApp(<FindCar />);
    await find("a red convertible");

    expect(screen.getByText("No live car matches this right now.")).toBeInTheDocument();
    expect(chipTexts()).toHaveLength(4);
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("a new search replaces the previous results", async () => {
    const fetch = stubFind(jsonResponse(200, findAnswer(NOW, "en")));
    renderInApp(<FindCar />);
    await find("family car");
    fetch.mockResolvedValue(jsonResponse(200, answerWith({ results: [] })));
    await find(" again");

    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByText("No live car matches this right now.")).toBeInTheDocument();
  });
});

describe("refusals (FC-3)", () => {
  it("AC-10: a 429 says the wait in minutes", async () => {
    stubFind(
      new Response(JSON.stringify({ status: 429, code: "rate_limited", request_id: "r-1" }), {
        status: 429,
        headers: { "Content-Type": "application/problem+json", "Retry-After": "1500" },
      }),
    );
    renderInApp(<FindCar />);
    await find("family car");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "You have searched many times in the last hour. Try again in 25 minutes.",
    );
    expect(screen.getByLabelText("Describe the car you need")).toHaveValue("family car");
  });

  it("AC-10: a 503 says to try again later, with no error code", async () => {
    stubFind(jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "r-2" }));
    renderInApp(<FindCar />, { locale: "he" });
    await find("רכב משפחתי", "תיאור הרכב שמחפשים");

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("החיפוש לפי תיאור לא זמין כרגע. אפשר לנסות שוב מאוחר יותר.");
    expect(alert).not.toHaveTextContent("503");
    expect(alert).not.toHaveTextContent("find_unavailable");
  });
});
