import { act, fireEvent, render, screen } from "@testing-library/react";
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
        held.push({ path: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null, answer });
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

    await requests.answerLast(LOOKUP, jsonResponse(200, plateLookup(PLATES.ok)));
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
});
