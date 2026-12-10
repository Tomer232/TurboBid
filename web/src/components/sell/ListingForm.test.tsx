import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createFormats } from "@/i18n/format";
import type { CarCard } from "@/lib/api/types";
import {
  createRequest,
  emptyFields,
  listingFieldProblems,
  localInputValue,
  type ListingFields,
} from "@/lib/listing-fields";
import {
  draftListing,
  GENERATED_TEXT,
  NEVER_TESTED_PLATE,
  PLATES,
  plateLookup,
  REGISTRY_MILEAGE,
} from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { ListingForm } from "./ListingForm";

const TESTED_CAR = plateLookup(PLATES.ok).car as CarCard;
const NEVER_TESTED_CAR = plateLookup(NEVER_TESTED_PLATE).car as CarCard;
const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.parse("2026-12-07T10:00:00Z");

const VALID: ListingFields = {
  ...emptyFields(null),
  mileage: "86400",
  starting_price: "60000",
  reserve_price: "70000",
  title: { he: "", en: "Mazda 3, one owner" },
};

describe("the listing form's limits (AC-21, NF-28)", () => {
  it.each([
    [{ mileage: "-1" }, "mileage", "greater_than_equal"],
    [{ mileage: "1000000" }, "mileage", "less_than_equal"],
    [{ title: { he: "", en: "Kia" } }, "title.en", "string_too_short"],
    [{ title: { he: "x".repeat(121), en: "Mazda 3, one owner" } }, "title.he", "string_too_long"],
    [{ title: { he: "", en: "" } }, "title", "missing"],
    [{ description: { he: "x".repeat(5001), en: "" } }, "description.he", "string_too_long"],
    [{ reserve_price: "59999" }, "reserve_price", "reserve_below_start"],
    [{ starting_price: "499", reserve_price: "" }, "starting_price", "starting_price_too_low"],
    [{ starting_price: "5000001", reserve_price: "" }, "starting_price", "starting_price_too_high"],
    [{ reserve_price: "5000001" }, "reserve_price", "reserve_price_too_high"],
  ] as const)("%o is refused on %s", (change, field, problem) => {
    expect(listingFieldProblems({ ...VALID, ...change }, null, NOW)).toEqual({ [field]: problem });
  });

  it("accepts the limits themselves", () => {
    expect(listingFieldProblems({ ...VALID, mileage: "0", title: { he: "x".repeat(5), en: "" } }, null, NOW)).toEqual({});
    expect(
      listingFieldProblems({ ...VALID, mileage: "999999", title: { he: "", en: "x".repeat(120) }, reserve_price: "60000" }, null, NOW),
    ).toEqual({});
    expect(listingFieldProblems({ ...VALID, reserve_price: "" }, null, NOW)).toEqual({});
    expect(listingFieldProblems({ ...VALID, starting_price: "500", reserve_price: "" }, null, NOW)).toEqual({});
    expect(
      listingFieldProblems({ ...VALID, starting_price: "5000000", reserve_price: "5000000" }, null, NOW),
    ).toEqual({});
  });

  it("L-16: the registry's last reading is the lowest mileage", () => {
    expect(listingFieldProblems({ ...VALID, mileage: "111894" }, 111_895, NOW)).toEqual({ mileage: "mileage_below_registry" });
    expect(listingFieldProblems({ ...VALID, mileage: "111895" }, 111_895, NOW)).toEqual({});
  });

  it.each([
    [9 * 60 * 1000, "custom_end_out_of_range"],
    [31 * 24 * HOUR_MS, "custom_end_out_of_range"],
    [11 * 60 * 1000, undefined],
    [30 * 24 * HOUR_MS - 60 * 1000, undefined],
  ])("L-4: a custom end %i ms ahead gives %s", (ahead, problem) => {
    const fields = { ...VALID, duration: "custom" as const, custom_ends_at: localInputValue(new Date(NOW + ahead)) };
    expect(listingFieldProblems(fields, null, NOW).custom_ends_at).toBe(problem);
  });

  it("LS-6, LS-9: sends only the languages that have text, and a fixed duration has no end time", () => {
    expect(createRequest(PLATES.ok, { ...VALID, duration: "30d" })).toEqual({
      plate: PLATES.ok,
      mileage: 86400,
      starting_price: 60000,
      reserve_price: 70000,
      duration: "30d",
      custom_ends_at: null,
      title: { en: "Mazda 3, one owner" },
      description: {},
    });
  });
});

interface ApiAnswers {
  text?: () => Response;
  create?: () => Response;
}

/** Answers the text route and the create route; anything else is a test mistake. */
function stubApi({ text = () => jsonResponse(200, GENERATED_TEXT), create = () => jsonResponse(201, draftListing(NOW)) }: ApiAnswers = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/listing/listings/text") return text();
    if (url === "/api/listing/listings") return create();
    throw new Error(`unexpected call to ${url}`);
  });
}

function callsTo(fetchMock: ReturnType<typeof stubApi>, url: string) {
  return fetchMock.mock.calls.filter(([called]) => String(called) === url);
}

function bodyOf(fetchMock: ReturnType<typeof stubApi>, url: string): unknown {
  const [[, init]] = callsTo(fetchMock, url);
  return JSON.parse(String(init?.body));
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function fillNumbers({ mileage, start = "60000" }: { mileage?: string; start?: string } = {}) {
  if (mileage !== undefined) type("Current mileage (km)", mileage);
  type("Starting price (NIS)", start);
}

function writeButton(): HTMLElement {
  return screen.getByRole("button", { name: /^(Write my listing|Write again)$/ });
}

async function writeListing() {
  fireEvent.click(writeButton());
  await screen.findByRole("tablist");
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
}

function renderForm(car: CarCard | null = TESTED_CAR, locale: "en" | "he" = "en") {
  return renderInApp(<ListingForm plate={PLATES.ok} car={car} />, { locale });
}

const STARTING_PRICE_LABEL = { en: "Starting price (NIS)", he: "מחיר פתיחה (ש״ח)" } as const;

describe("spec 044 AC-19: the starting price limits (SP-5)", () => {
  it.each([
    { locale: "en", start: "300", message: "The starting price must be at least ₪500." },
    { locale: "en", start: "6000000", message: "The starting price can be at most ₪5,000,000." },
    { locale: "he", start: "300", message: `מחיר הפתיחה חייב להיות לפחות ${createFormats("he").price(500)}.` },
    {
      locale: "he",
      start: "6000000",
      message: `מחיר הפתיחה יכול להיות לכל היותר ${createFormats("he").price(5_000_000)}.`,
    },
  ] as const)("$start in $locale shows our message and sends nothing", ({ locale, start, message }) => {
    const fetchMock = stubApi();
    renderForm(TESTED_CAR, locale);

    const field = screen.getByLabelText(STARTING_PRICE_LABEL[locale]);
    fireEvent.change(field, { target: { value: start } });
    fireEvent.submit(field.closest("form")!);

    expect(field.getAttribute("aria-describedby")).toBeTruthy();
    const error = document.getElementById(field.getAttribute("aria-describedby")!)!;
    expect(error.textContent).toBe(message);
    expect(error.querySelector('[dir="ltr"]')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("mileage from the registry (WS-1, AC-21)", () => {
  it("AC-21: the registry's reading fills the field, and the helper line gives it with its test date", () => {
    renderForm();
    const mileage = screen.getByLabelText("Current mileage (km)");
    expect(mileage).toHaveValue(REGISTRY_MILEAGE.km);
    expect(mileage).toHaveAccessibleDescription(
      "The registry's reading at the last annual test, on 14/05/2026: 81,250 km. The mileage cannot be lower.",
    );
  });

  it("AC-21: a lower number shows the error as it is typed and blocks continuing", () => {
    const fetchMock = stubApi();
    renderForm();
    type("Current mileage (km)", "81249");
    expect(screen.getByLabelText("Current mileage (km)")).toHaveAccessibleDescription(
      /Cannot be lower than 81,250 km, the registry's reading at the test on 14\/05\/2026\./,
    );
    expect(writeButton()).toBeDisabled();
    fillNumbers();
    submit();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("AC-21: without a registry reading the field is empty, and continuing without a number is blocked", () => {
    const fetchMock = stubApi();
    renderForm(NEVER_TESTED_CAR);
    expect(screen.getByLabelText("Current mileage (km)")).toHaveValue(null);
    fillNumbers();
    submit();
    expect(screen.getByLabelText("Current mileage (km)")).toHaveAccessibleDescription("Fill in this field.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("LS-8: the server's mileage_below_registry shows on the mileage field with its reading", async () => {
    stubApi({
      create: () =>
        jsonResponse(422, { status: 422, code: "mileage_below_registry", request_id: "r-4", last_test_km: 90000, last_test_date: "2026-06-01" }),
    });
    renderForm();
    await writeListing();
    fillNumbers();
    submit();
    await waitFor(() =>
      expect(screen.getByLabelText("Current mileage (km)")).toHaveAccessibleDescription(
        /Cannot be lower than 90,000 km, the registry's reading at the test on 01\/06\/2026\./,
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("the auction's length (WS-2, AC-22)", () => {
  it("AC-22: 30 days is sent as 30d, with no end time", async () => {
    const fetchMock = stubApi();
    renderForm();
    await writeListing();
    fillNumbers();
    fireEvent.change(screen.getByLabelText("Auction length"), { target: { value: "30d" } });
    expect(screen.queryByLabelText("Auction ends at")).not.toBeInTheDocument();
    submit();
    await waitFor(() => expect(callsTo(fetchMock, "/api/listing/listings")).toHaveLength(1));
    expect(bodyOf(fetchMock, "/api/listing/listings")).toMatchObject({ duration: "30d", custom_ends_at: null });
  });

  it("AC-22: Custom shows a date and time input, and its value is sent in UTC", async () => {
    const fetchMock = stubApi();
    renderForm();
    await writeListing();
    fillNumbers();
    fireEvent.change(screen.getByLabelText("Auction length"), { target: { value: "custom" } });
    const endsAt = screen.getByLabelText("Auction ends at");
    expect(endsAt).toHaveAttribute("type", "datetime-local");
    const local = localInputValue(new Date(Date.now() + 3 * HOUR_MS));
    fireEvent.change(endsAt, { target: { value: local } });
    submit();
    await waitFor(() => expect(callsTo(fetchMock, "/api/listing/listings")).toHaveLength(1));
    expect(bodyOf(fetchMock, "/api/listing/listings")).toMatchObject({
      duration: "custom",
      custom_ends_at: new Date(local).toISOString(),
    });
  });

  it("AC-22: a custom end outside 10 minutes to 30 days is refused before sending", async () => {
    const fetchMock = stubApi();
    renderForm();
    await writeListing();
    fillNumbers();
    fireEvent.change(screen.getByLabelText("Auction length"), { target: { value: "custom" } });
    type("Auction ends at", localInputValue(new Date(Date.now() + 5 * 60 * 1000)));
    submit();
    expect(screen.getByLabelText("Auction ends at")).toHaveAccessibleDescription(
      /Pick a time from 10 minutes to 30 days from now\./,
    );
    expect(callsTo(fetchMock, "/api/listing/listings")).toHaveLength(0);
  });
});

describe("the generated text (WS-3, AC-23, AC-24)", () => {
  it("AC-23: write my listing waits for a looked-up car and a valid mileage", () => {
    stubApi();
    renderForm(NEVER_TESTED_CAR);
    expect(writeButton()).toBeDisabled();
    expect(screen.getByText("Enter a valid mileage first.")).toBeInTheDocument();
    type("Current mileage (km)", "18500");
    expect(writeButton()).toBeEnabled();
  });

  it("AC-23: sends the plate and the mileage, then both tabs hold the text, the page's language first, editable", async () => {
    const fetchMock = stubApi();
    renderForm();
    await writeListing();

    expect(bodyOf(fetchMock, "/api/listing/listings/text")).toEqual({ plate: PLATES.ok, mileage: REGISTRY_MILEAGE.km });
    const tabs = within(screen.getByRole("tablist")).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["English", "Hebrew"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Title")).toHaveValue(GENERATED_TEXT.title.en);
    expect(screen.getByLabelText("Description, optional")).toHaveValue(GENERATED_TEXT.description.en);

    // The tabs are Radix tabs, which select on mouse down.
    fireEvent.mouseDown(tabs[1]);
    const hebrewTitle = screen.getByLabelText("Title");
    expect(hebrewTitle).toHaveValue(GENERATED_TEXT.title.he);
    expect(hebrewTitle).toHaveAttribute("lang", "he");
    expect(hebrewTitle).toHaveAttribute("dir", "rtl");
    fireEvent.change(hebrewTitle, { target: { value: "מאזדה 3, שמורה" } });
    expect(screen.getByLabelText("Title")).toHaveValue("מאזדה 3, שמורה");
  });

  it("WS-3: on the Hebrew page the Hebrew tab comes first", async () => {
    stubApi();
    renderForm(TESTED_CAR, "he");
    fireEvent.click(screen.getByRole("button", { name: "כתבו לי את המודעה" }));
    const tabs = within(await screen.findByRole("tablist")).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["עברית", "אנגלית"]);
    expect(screen.getByLabelText("כותרת")).toHaveValue(GENERATED_TEXT.title.he);
  });

  it("spec 023 AC-11: the arrow keys move between the language tabs", async () => {
    stubApi();
    renderForm();
    await writeListing();
    const [english, hebrew] = within(screen.getByRole("tablist")).getAllByRole("tab");

    english.focus();
    fireEvent.keyDown(english, { key: "ArrowRight" });
    await waitFor(() => expect(hebrew).toHaveFocus());
    expect(hebrew).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Title")).toHaveValue(GENERATED_TEXT.title.he);

    fireEvent.keyDown(hebrew, { key: "ArrowLeft" });
    await waitFor(() => expect(english).toHaveFocus());
    expect(screen.getByLabelText("Title")).toHaveValue(GENERATED_TEXT.title.en);
  });

  it("AC-24: without an edit, write again does not ask", async () => {
    const fetchMock = stubApi();
    renderForm();
    await writeListing();
    fireEvent.click(writeButton());
    expect(screen.queryByText("Writing again replaces your changes in both languages.")).not.toBeInTheDocument();
    await waitFor(() => expect(callsTo(fetchMock, "/api/listing/listings/text")).toHaveLength(2));
  });

  it("AC-24: after an edit, write again asks first, and keeping the text sends nothing", async () => {
    const fetchMock = stubApi();
    renderForm();
    await writeListing();
    type("Description, optional", "My own words.");

    fireEvent.click(writeButton());
    expect(screen.getByRole("group", { name: "Writing again replaces your changes in both languages." })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep my text" }));
    expect(callsTo(fetchMock, "/api/listing/listings/text")).toHaveLength(1);
    expect(screen.getByLabelText("Description, optional")).toHaveValue("My own words.");

    fireEvent.click(writeButton());
    fireEvent.click(screen.getByRole("button", { name: "Replace my text" }));
    await waitFor(() => expect(screen.getByLabelText("Description, optional")).toHaveValue(GENERATED_TEXT.description.en));
    expect(callsTo(fetchMock, "/api/listing/listings/text")).toHaveLength(2);
  });
});

describe("when no text comes back (WS-4, AC-25)", () => {
  it.each([
    [503, "text_unavailable", "Writing the listing is not available right now."],
    [429, "rate_limited", "Too many requests. Try again later."],
  ])("AC-25: %i %s shows its message, and a typed title lets the seller continue", async (status, code, message) => {
    const fetchMock = stubApi({ text: () => jsonResponse(status, { status, code, request_id: "r-5" }) });
    renderForm();
    fireEvent.click(writeButton());

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByText("You can type the title and description yourself.")).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("");
    type("Title", "Mazda 3, one owner");
    fillNumbers();
    submit();

    await waitFor(() => expect(callsTo(fetchMock, "/api/listing/listings")).toHaveLength(1));
    expect(bodyOf(fetchMock, "/api/listing/listings")).toMatchObject({ title: { en: "Mazda 3, one owner" }, description: {} });
  });

  it("WS-4: creating with no text at all opens the fields and asks for a title", () => {
    const fetchMock = stubApi();
    renderForm();
    fillNumbers();
    submit();
    expect(screen.getByLabelText("Title")).toHaveAccessibleDescription(/Fill in this field\./);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("creating the draft (W-3, AC-21)", () => {
  it("sends both languages' text, whole numbers and the plate's digits, then forgets the form", async () => {
    const fetchMock = stubApi();
    renderForm();
    await writeListing();
    fillNumbers();
    type("Reserve price (NIS), optional", "70000");
    submit();

    await waitFor(() => expect(callsTo(fetchMock, "/api/listing/listings")).toHaveLength(1));
    expect(bodyOf(fetchMock, "/api/listing/listings")).toEqual({
      plate: PLATES.ok,
      mileage: REGISTRY_MILEAGE.km,
      starting_price: 60000,
      reserve_price: 70000,
      duration: "7d",
      custom_ends_at: null,
      title: GENERATED_TEXT.title,
      description: GENERATED_TEXT.description,
    });
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  it("AC-21: a server 422 reserve_below_start is shown on the reserve field", async () => {
    stubApi({ create: () => jsonResponse(422, { status: 422, code: "reserve_below_start", request_id: "r-1" }) });
    renderForm();
    await writeListing();
    fillNumbers();
    submit();

    await waitFor(() =>
      expect(screen.getByLabelText("Reserve price (NIS), optional")).toHaveAccessibleDescription(
        /Must be at least the starting price\./,
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("044 AC-19 / SP-5: a server starting_price_too_low lands on the starting price field", async () => {
    stubApi({
      create: () =>
        jsonResponse(422, { status: 422, code: "starting_price_too_low", request_id: "r-3", minimum_starting_price: 500 }),
    });
    renderForm();
    await writeListing();
    fillNumbers();
    submit();

    await waitFor(() =>
      expect(screen.getByLabelText("Starting price (NIS)")).toHaveAccessibleDescription(
        "The starting price must be at least ₪500.",
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("AC-21: 409 plate_already_listed shows its sentence", async () => {
    stubApi({ create: () => jsonResponse(409, { status: 409, code: "plate_already_listed", request_id: "r-2" }) });
    renderForm();
    await writeListing();
    fillNumbers();
    submit();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This car already has a listing that is being checked or is live.",
    );
  });

  it("UI-5: a 422 validation_error shows each field's message next to its field", async () => {
    stubApi({
      create: () =>
        jsonResponse(422, {
          status: 422,
          code: "validation_error",
          request_id: "r-3",
          errors: [{ field: "title.en", message: "string_too_long" }],
        }),
    });
    renderForm();
    await writeListing();
    fillNumbers();
    submit();

    expect(await screen.findByRole("alert")).toHaveTextContent("Some fields need a change.");
    expect(screen.getByLabelText("Title")).toHaveAccessibleDescription(/This is too long\./);
  });
});
