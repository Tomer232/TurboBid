import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageSwitch } from "@/components/header/LanguageSwitch";
import type { UserOut } from "@/lib/api/types";
import { GENERATED_TEXT, PLATES, plateLookup, SELLER } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { CreateListing } from "./CreateListing";

const SELLER_USER: UserOut = { ...SELLER, locale: "he" };
const TYPED_PLATE = "12-345-678";

/** Each locale's words for what the test reads and clicks. */
const WORDS = {
  he: {
    plate: "מספר רכב",
    lookUp: "חיפוש",
    details: "פרטי המודעה",
    car: "ממאגר משרד התחבורה",
    mileage: "קילומטראז׳ נוכחי",
    start: "מחיר פתיחה (ש״ח)",
    reserve: "מחיר מינימום (ש״ח), לא חובה",
    duration: "משך המכירה",
    write: "כתבו לי תיאור",
    description: "תיאור, לא חובה",
    tabs: ["עברית", "אנגלית"],
    switchTo: "English",
  },
  en: {
    plate: "Plate number",
    lookUp: "Look up",
    details: "About the listing",
    car: "From the registry",
    mileage: "Current mileage (km)",
    start: "Starting price (NIS)",
    reserve: "Reserve price (NIS), optional",
    duration: "Auction length",
    write: "Write my description",
    description: "Description, optional",
    tabs: ["English", "Hebrew"],
    switchTo: "עברית",
  },
} as const;

type Locale = keyof typeof WORDS;

function stubApi() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/listing/listings/text") return jsonResponse(200, GENERATED_TEXT);
    if (url.startsWith("/api/listing/registry/plates/")) return jsonResponse(200, plateLookup(url.split("/").pop()!));
    throw new Error(`unexpected call to ${url}`);
  });
}

/** The sell page in one locale, with the header's language switch above it. */
function renderSellPage(locale: Locale) {
  return renderInApp(
    <>
      <LanguageSwitch />
      <CreateListing />
    </>,
    { locale, user: { ...SELLER_USER, locale } },
  );
}

/** AC-26's seller: looks up a plate, sets the numbers and the length, has the description
 * written, and edits it in the page's language (059E: the form has no title). */
async function fillTheForm(locale: Locale, editedDescription: string) {
  const words = WORDS[locale];
  fireEvent.change(screen.getByLabelText(words.plate), { target: { value: TYPED_PLATE } });
  fireEvent.click(screen.getByRole("button", { name: words.lookUp }));
  await screen.findByRole("heading", { name: words.details });
  fireEvent.change(screen.getByLabelText(words.mileage), { target: { value: "90000" } });
  fireEvent.change(screen.getByLabelText(words.start), { target: { value: "60000" } });
  fireEvent.change(screen.getByLabelText(words.reserve), { target: { value: "70000" } });
  fireEvent.change(screen.getByLabelText(words.duration), { target: { value: "30d" } });
  fireEvent.click(screen.getByRole("button", { name: words.write }));
  await screen.findByRole("tablist");
  fireEvent.change(screen.getByLabelText(words.description), { target: { value: editedDescription } });
}

/** Everything the seller gave, read back from the page in the other locale. */
function expectTheFormKept(locale: Locale, edited: { language: "he" | "en"; text: string }) {
  const words = WORDS[locale];
  expect(screen.getByLabelText(words.plate)).toHaveValue(TYPED_PLATE);
  expect(screen.getByRole("region", { name: words.car })).toBeInTheDocument();
  expect(screen.getByLabelText(words.mileage)).toHaveValue(90000);
  expect(screen.getByLabelText(words.start)).toHaveValue(60000);
  expect(screen.getByLabelText(words.reserve)).toHaveValue(70000);
  expect(screen.getByLabelText(words.duration)).toHaveValue("30d");

  const tabs = within(screen.getByRole("tablist")).getAllByRole("tab");
  expect(tabs.map((tab) => tab.textContent)).toEqual(words.tabs);
  const pageLanguage = locale;
  const otherLanguage = locale === "he" ? "en" : "he";
  const expected = (language: "he" | "en") =>
    language === edited.language ? edited.text : GENERATED_TEXT.description[language];

  expect(screen.getByLabelText(words.description)).toHaveValue(expected(pageLanguage));
  // The tabs are Radix tabs, which select on mouse down.
  fireEvent.mouseDown(tabs[1]);
  expect(screen.getByLabelText(words.description)).toHaveValue(expected(otherLanguage));
  expect(screen.queryByRole("textbox", { name: /^(Title|כותרת)$/ })).not.toBeInTheDocument();
}

describe("switching language keeps the sell form (WS-5, W-11, AC-26)", () => {
  it.each([
    ["he", "en", "מאזדה 3, מטופלת ושמורה"],
    ["en", "he", "Mazda 3, kept in one family"],
  ] as const)("AC-26: filled in /%s, everything is still there in /%s", async (from, to, editedDescription) => {
    const fetchMock = stubApi();
    const first = renderSellPage(from);
    await fillTheForm(from, editedDescription);
    // Nothing the seller typed goes into the link to the other language.
    const switchHref = screen.getByRole("link", { name: WORDS[from].switchTo }).getAttribute("href") ?? "";
    expect(switchHref).not.toMatch(/\d{7}/);
    const callsBeforeSwitch = fetchMock.mock.calls.length;

    // The switch loads the page again under the other locale: a fresh tree, same tab.
    first.unmount();
    renderSellPage(to);

    await waitFor(() => expect(screen.getByRole("tablist")).toBeInTheDocument());
    expectTheFormKept(to, { language: from, text: editedDescription });
    expect(fetchMock.mock.calls.length).toBe(callsBeforeSwitch);
  });

  it("a new plate starts a new listing: the saved fields belong to the old one", async () => {
    stubApi();
    const first = renderSellPage("en");
    await fillTheForm("en", "Mazda 3, kept in one family");
    first.unmount();
    renderSellPage("en");

    fireEvent.change(screen.getByLabelText("Plate number"), { target: { value: PLATES.ok_personal_import } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    await screen.findByRole("heading", { name: "About the listing" });
    expect(screen.getByLabelText("Starting price (NIS)")).toHaveValue(null);
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });
});
