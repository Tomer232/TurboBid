import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES, QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { UserOut } from "@/lib/api/types";
import { findAnswer, PLATES, plateLookup } from "../../../test/fixtures.mjs";
import { jsonResponse } from "../../../test/render";
import { HomeSearch } from "./HomeSearch";

const route = vi.hoisted(() => ({ pathname: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
}));

const NOW = Date.parse("2026-12-15T10:00:00Z");
const SELLER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000001", display_name: "Noa Seller", locale: "he" };
const DRAFT_ID = "d1000000-0000-4000-8000-000000000001";
const SALE_WORDS = "אני רוצה למכור את 12-345-678";
const LOOKUP = `/api/listing/registry/plates/${PLATES.ok}`;
const DRAFTS = "/api/listing/sell/drafts";

/** Each request by its path, held until the test answers it. */
function holdRequests() {
  const held: { path: string; method: string; body: unknown; answer: (response: Response) => void }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(
    (input, init) =>
      new Promise<Response>((answer) => {
        // 065D: a file goes as form data, kept as it was sent.
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : (init?.body ?? null);
        held.push({ path: String(input), method: init?.method ?? "GET", body, answer });
      }),
  );
  const to = (path: string, method?: string) => held.filter((request) => request.path === path && (!method || request.method === method));
  return {
    to,
    answerLast: (path: string, response: Response, method?: string) => act(async () => to(path, method).at(-1)!.answer(response)),
  };
}

/** Header Sell, as the navigation emits it. */
function SellButton() {
  const { workspace } = useConversation();
  return <button type="button" onClick={() => workspace.emit({ kind: "sell", words: null })}>Sell</button>;
}

/** Counts the Sell signals, to prove the words are handed over once. */
function SellSignals({ heard }: { heard: (string | null)[] }) {
  const { workspace } = useConversation();
  useEffect(() => workspace.subscribe((event) => event.kind === "sell" && heard.push(event.words)), [workspace, heard]);
  return null;
}

function app(locale: Locale, user: UserOut | null, heard: (string | null)[] = []) {
  route.pathname = `/${locale}`;
  return (
    <SessionContext.Provider value={{ user, setUser: vi.fn() }}>
      <ConversationProvider>
        <SellSignals heard={heard} />
        <NextIntlClientProvider key={locale} locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
          <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>
            <SellButton />
            <HomeSearch sellerDrafts>
              <p>the browsing view</p>
            </HomeSearch>
          </QuestionLanguageProvider>
        </NextIntlClientProvider>
      </ConversationProvider>
    </SessionContext.Provider>
  );
}

const intakeText = (locale: Locale) => MESSAGES[locale].seller_intake as Record<string, string>;

function bar(): HTMLInputElement {
  return document.querySelector("#chat-bar input")!;
}

function send(text: string) {
  fireEvent.change(bar(), { target: { value: text } });
  fireEvent.submit(bar().form!);
}

/** The registry's car with no last-test reading, so the km are the seller's to give (B3). */
function lookupWithoutReading() {
  const lookup = plateLookup(PLATES.ok);
  return { ...lookup, car: { ...lookup.car, last_test_km: null, last_test_date: null } };
}

function draftOut(revision: number, terms: Record<string, unknown>) {
  return { kind: "intake", id: DRAFT_ID, revision, car: plateLookup(PLATES.ok).car, terms, title: { he: "", en: "" }, missing: [], next_step: "photos", saved_at: "2026-12-15T10:00:00Z" };
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("065B with SELLER_DRAFTS_ENABLED: sale words open the seller conversation", () => {
  it("hands the words over once, asks the price before the registry answers, and saves the early price privately", async () => {
    const requests = holdRequests();
    const heard: (string | null)[] = [];
    render(app("he", SELLER, heard));
    send(SALE_WORDS);
    await requests.answerLast("/api/listing/listings/find", jsonResponse(200, { ...findAnswer(NOW, "he"), intent: "sell" }));

    expect(heard).toEqual([SALE_WORDS]);
    const log = screen.getByRole("log");
    expect(log).toHaveTextContent(SALE_WORDS);
    expect(log).toHaveTextContent(intakeText("he").ask_starting_price);
    expect(requests.to(LOOKUP)).toHaveLength(1);
    expect(requests.to("/api/listing/sell/turns")).toHaveLength(0);

    send("45 אלף");
    expect(bar()).toHaveValue("");
    expect(requests.to(DRAFTS)).toHaveLength(0);

    await requests.answerLast(LOOKUP, jsonResponse(200, lookupWithoutReading()));
    expect(requests.to(DRAFTS, "POST")).toHaveLength(1);
    expect(requests.to(DRAFTS, "POST")[0].body).toMatchObject({ plate: PLATES.ok });
    await requests.answerLast(DRAFTS, jsonResponse(201, draftOut(1, {})), "POST");
    const patches = requests.to(`${DRAFTS}/${DRAFT_ID}`, "PATCH");
    expect(patches).toHaveLength(1);
    expect(patches[0].body).toMatchObject({ starting_price: 45_000, duration: "7d", expected_revision: 1 });
    await requests.answerLast(`${DRAFTS}/${DRAFT_ID}`, jsonResponse(200, draftOut(2, { starting_price: 45_000, duration: "7d" })), "PATCH");
    expect(screen.getByText(intakeText("he").saved)).toBeInTheDocument();
    expect(requests.to("/api/listing/listings/find")).toHaveLength(1);
    // 065D: with the photos asked for and the draft saved, files go straight into it.
    const uploads = MESSAGES.he.sell_uploads as Record<string, string>;
    expect(screen.getByRole("button", { name: uploads.add })).toBeInTheDocument();
  });

  it("065E L-5–8/11/15/17: typed km and Hebrew edits publish only the accepted revision, then link to the live listing", async () => {
    const requests = holdRequests();
    render(app("he", SELLER));
    send(SALE_WORDS);
    await requests.answerLast("/api/listing/listings/find", jsonResponse(200, { ...findAnswer(NOW, "he"), intent: "sell" }));
    await requests.answerLast(LOOKUP, jsonResponse(200, lookupWithoutReading()));
    const path = DRAFTS + "/" + DRAFT_ID;
    const listing = "/api/listing/listings/" + DRAFT_ID;
    const photo = { id: "front", position: 1, purpose: "gallery", role: "exterior", status: "accepted", original_filename: "front.jpg" };
    const terms = { starting_price: 45000, duration: "7d" };
    const draft = { ...draftOut(1, terms), files: [photo] };
    await requests.answerLast(DRAFTS, jsonResponse(200, draft), "POST");
    const publish = () => screen.getByRole("button", { name: "פרסום למכירה" });
    expect(publish()).toBeDisabled();
    send("95000");
    const copy = { title: { he: "מאזדה", en: "Mazda" }, description: { he: "תיאור", en: "Description" } };
    await requests.answerLast("/api/listing/listings/text", jsonResponse(200, copy));
    expect(requests.to(path, "PATCH")[0].body).toMatchObject({ mileage: 95000, expected_revision: 1 });
    const saved = { ...draft, ...copy, revision: 2, terms: { ...terms, mileage: 95000 } };
    await requests.answerLast(path, jsonResponse(200, saved), "PATCH");
    expect(publish()).toBeEnabled();
    send("תוריד ל־42,000 ותדגיש את מערכות הבטיחות");
    expect(publish()).toBeDisabled();
    await requests.answerLast("/api/listing/listings/text", jsonResponse(200, copy));
    expect(requests.to(path, "PATCH")[1].body).toMatchObject({ starting_price: 42000, expected_revision: 2 });
    await requests.answerLast(path, jsonResponse(200, { ...saved, revision: 3, terms: { ...saved.terms, starting_price: 42000 } }), "PATCH");
    expect(requests.to(path + "/complete")).toHaveLength(0);
    expect(requests.to(listing + "/submit")).toHaveLength(0);
    fireEvent.click(publish());
    expect(requests.to(path + "/complete")[0].body).toMatchObject({ expected_revision: 3 });
    await requests.answerLast(path + "/complete", jsonResponse(409, { status: 409, code: "draft_changed", request_id: null }));
    expect(publish()).toBeDisabled();
    await requests.answerLast(path, jsonResponse(200, { ...saved, revision: 4, terms: { ...saved.terms, starting_price: 43000 } }), "GET");
    expect(requests.to(listing + "/submit")).toHaveLength(0);
    expect(requests.to(path + "/complete")).toHaveLength(1);
    fireEvent.click(publish());
    expect(requests.to(path + "/complete")[1].body).toMatchObject({ expected_revision: 4 });
    await requests.answerLast(path + "/complete", jsonResponse(200, { kind: "listing", id: DRAFT_ID, status: "draft" }));
    await requests.answerLast(listing + "/submit", jsonResponse(200, { status: "checking" }));
    await requests.answerLast(listing, jsonResponse(200, { status: "live", badges: [] }));
    expect(screen.getByRole("link", { name: (MESSAGES.he.draft_card as Record<string, string>).open_listing })).toHaveAttribute("href", "/he/listings/" + DRAFT_ID);
    expect(requests.to(listing + "/submit")).toHaveLength(1);
  });

  it.each(["draft", "check_failed", "closed"] as const)("065E: a foreign %s replaces stale approval with a destination link", async (status) => {
    const requests = holdRequests();
    render(app("he", SELLER));
    send(SALE_WORDS);
    await requests.answerLast("/api/listing/listings/find", jsonResponse(200, { ...findAnswer(NOW, "he"), intent: "sell" }));
    await requests.answerLast(LOOKUP, jsonResponse(200, plateLookup(PLATES.ok)));
    const draft = draftOut(4, { starting_price: 45000, duration: "7d", mileage: 95000 });
    const photo = { id: "front", position: 1, purpose: "gallery", role: "exterior", status: "accepted", original_filename: "front.jpg" };
    await requests.answerLast(DRAFTS, jsonResponse(200, { ...draft, files: [photo], description: { he: "תיאור", en: "Description" } }), "POST");
    fireEvent.click(screen.getByRole("button", { name: "פרסום למכירה" }));
    const destination = { kind: "listing", id: DRAFT_ID, status };
    const listing = "/api/listing/listings/" + DRAFT_ID;
    await requests.answerLast(DRAFTS + "/" + DRAFT_ID + "/complete", jsonResponse(409, { status: 409, code: "draft_converted", destination }));
    await requests.answerLast(listing, jsonResponse(200, { status, badges: [] }));
    expect(requests.to(listing + "/submit")).toHaveLength(0);
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    const route = status === "closed" ? "/he/listings/" : "/he/sell/";
    expect(screen.getByRole("link", { name: intakeText("he").open_destination })).toHaveAttribute("href", route + DRAFT_ID);
    const messages = MESSAGES.he.draft_card as Record<string, Record<string, string>>;
    expect(screen.getByText(messages.state[status])).toBeInTheDocument();
  });

  it("keeps the conversation through a language switch", async () => {
    const requests = holdRequests();
    const view = render(app("he", SELLER));
    fireEvent.click(screen.getByRole("button", { name: "Sell" }));
    send(PLATES.ok);
    view.rerender(app("en", SELLER));
    expect(screen.getByRole("log")).toHaveTextContent(intakeText("en").ask_starting_price);
    expect(requests.to(LOOKUP)).toHaveLength(1);
  });

  it("signed out, Sell asks for the plate and the car is looked up but never saved", async () => {
    const requests = holdRequests();
    render(app("en", null));
    fireEvent.click(screen.getByRole("button", { name: "Sell" }));
    expect(screen.getByRole("log")).toHaveTextContent(intakeText("en").ask_plate);
    send(PLATES.ok);
    await requests.answerLast(LOOKUP, jsonResponse(200, plateLookup(PLATES.ok)));
    expect(screen.getByRole("log")).toHaveTextContent(/Sign in to save this car/);
    expect(requests.to(DRAFTS)).toHaveLength(0);
  });

  it.each([
    ["he", "במאגר משרד התחבורה רשומים", "81,250", "14.5.2026"],
    ["en", "The Ministry of Transport registry shows", "81,250", "14/05/2026"],
  ] as const)("B3: in %s, says the registry's last-test km and date once instead of asking, and saves nothing signed out", async (locale, opening, km, date) => {
    const requests = holdRequests();
    render(app(locale, null));
    fireEvent.click(screen.getByRole("button", { name: "Sell" }));
    send(PLATES.ok);
    await requests.answerLast(LOOKUP, jsonResponse(200, plateLookup(PLATES.ok)));
    const lines = screen.getAllByText((_, element) => element?.tagName === "P" && element.textContent!.startsWith(opening));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent(km);
    expect(lines[0]).toHaveTextContent(date);
    expect(screen.getByRole("log")).not.toHaveTextContent(intakeText(locale).ask_mileage);
    expect(requests.to(DRAFTS)).toHaveLength(0);
  });
});

describe("065D: the chat bar's attach and camera feed the seller's draft", () => {
  const PLATE_PHOTOS = "/api/listing/sell/plate-photos";
  const INSPECT = `${DRAFTS}/${DRAFT_ID}/inspect-file`;

  function photo(name: string): File {
    return new File(["x"], name, { type: "image/jpeg" });
  }

  function pickers(): HTMLInputElement[] {
    return [...document.querySelectorAll<HTMLInputElement>('input[type="file"]:not([capture])')];
  }

  async function savedDraft(requests: ReturnType<typeof holdRequests>) {
    render(app("en", SELLER));
    fireEvent.click(screen.getByRole("button", { name: "Sell" }));
    send(`${PLATES.ok} 45000`);
    await requests.answerLast(LOOKUP, jsonResponse(200, plateLookup(PLATES.ok)));
    await requests.answerLast(DRAFTS, jsonResponse(201, draftOut(1, {})), "POST");
    await requests.answerLast(`${DRAFTS}/${DRAFT_ID}`, jsonResponse(200, draftOut(2, { starting_price: 45_000, duration: "7d" })), "PATCH");
  }

  it("sends several files from the one picker to the draft's checks, never to the plate reader", async () => {
    const requests = holdRequests();
    await savedDraft(requests);

    const uploads = MESSAGES.en.sell_uploads as Record<string, string>;
    expect(screen.getByRole("button", { name: uploads.add })).toBeEnabled();
    const [picker, ...others] = pickers();
    expect(others).toEqual([]);
    expect(picker.multiple).toBe(true);
    expect(screen.getByText((MESSAGES.en.seller as Record<string, string>).document_consent)).toBeInTheDocument();

    await userEvent.upload(picker, [photo("a.jpg"), photo("b.jpg"), photo("c.jpg")]);

    // At most two files are checked at once.
    expect(requests.to(INSPECT, "POST")).toHaveLength(2);
    expect(requests.to(PLATE_PHOTOS)).toHaveLength(0);
    expect(screen.getAllByTestId("draft-upload")).toHaveLength(3);
  });

  it("takes files dropped on the conversation into the same queue", async () => {
    const requests = holdRequests();
    await savedDraft(requests);

    fireEvent.drop(screen.getByRole("log"), { dataTransfer: { files: [photo("dropped.jpg")] } });

    expect(requests.to(INSPECT, "POST")).toHaveLength(1);
    expect(screen.getAllByTestId("draft-upload")).toHaveLength(1);
  });

  it("before a draft exists, reads one photo's plate and starts selling that car", async () => {
    const requests = holdRequests();
    render(app("en", SELLER));
    const [picker] = pickers();
    expect(picker.multiple).toBe(false);

    await userEvent.upload(picker, photo("plate.jpg"));
    expect(requests.to(PLATE_PHOTOS, "POST")).toHaveLength(1);
    await requests.answerLast(PLATE_PHOTOS, jsonResponse(200, { plate: PLATES.ok }), "POST");

    expect(screen.getByRole("log")).toHaveTextContent(intakeText("en").ask_starting_price);
    expect(requests.to(LOOKUP)).toHaveLength(1);
    expect(requests.to(INSPECT)).toHaveLength(0);
  });
});
