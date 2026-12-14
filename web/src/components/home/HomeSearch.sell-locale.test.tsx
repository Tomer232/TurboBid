import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { useSelling } from "@/components/header/useSelling";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES, QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { SellTurnOut, UserOut } from "@/lib/api/types";
import { draftListing, findAnswer, PLATES, plateLookup } from "../../../test/fixtures.mjs";
import { jsonResponse } from "../../../test/render";
import { HomeSearch } from "./HomeSearch";

// The address the router reports; the setup's fixed one is a car page, not home.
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

const NOW = Date.parse("2026-12-14T10:00:00Z");
const BROWSING = "the browsing view";
const SELLER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000001", display_name: "Noa Seller", locale: "he" };
const OTHER_SELLER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000003", display_name: "Dana Seller", locale: "en" };
const FIRST_WORDS = "I want to sell my car";
const NEXT_WORDS = "90000 km";
const DRAFT = "starting at 60000";

const { car, model_stats } = plateLookup(PLATES.ok);
const ASKS_MILEAGE: SellTurnOut = {
  draft: { plate: PLATES.ok }, car, model_stats, listing: null, missing: ["mileage"], problems: [], ready: false,
};
const READY: SellTurnOut = {
  draft: { plate: PLATES.ok, mileage: 90000, starting_price: 60000, duration: "24h" },
  car, model_stats, listing: null, missing: [], problems: [], ready: true,
};

/** Each request by its path, held until the test answers it. */
function holdRequests() {
  const held: { path: string; body: unknown; answer: (response: Response) => void }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(
    (input, init) =>
      new Promise<Response>((answer) => {
        held.push({ path: String(input), body: init?.body ? JSON.parse(String(init.body)) : null, answer });
      }),
  );
  const to = (path: string) => held.filter((request) => request.path === path);
  return {
    to,
    answer: (path: string, index: number, response: Response) => act(async () => to(path)[index].answer(response)),
    answerLast: (path: string, response: Response) => act(async () => to(path).at(-1)!.answer(response)),
  };
}

/** The logo's reset, as the header's link calls it. */
function LogoReset() {
  const { resetActiveView } = useConversation();
  return <button type="button" onClick={resetActiveView}>logo</button>;
}

/** What the header's auction links read: whether the sell chat is open. */
function SellingMark() {
  return <p data-testid="selling">{String(useSelling())}</p>;
}

/** The conversation at the root, and below it the language's subtree, which Next remounts on a
 * switch of language, as the key does here. */
function app(locale: Locale, user: UserOut | null = SELLER) {
  route.pathname = `/${locale}`;
  return (
    <SessionContext.Provider value={{ user, setUser: vi.fn() }}>
      <SellingMark />
      <ConversationProvider>
        <NextIntlClientProvider key={locale} locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
          <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>
            <LogoReset />
            <HomeSearch>
              <p>{BROWSING}</p>
            </HomeSearch>
          </QuestionLanguageProvider>
        </NextIntlClientProvider>
      </ConversationProvider>
    </SessionContext.Provider>
  );
}

const sellChat = (locale: Locale) => MESSAGES[locale].sell_chat as Record<string, string>;
const sellForm = (locale: Locale) => MESSAGES[locale].sell as Record<string, string>;

function bar(): HTMLInputElement {
  return document.querySelector("#chat-bar input")!;
}

function type(text: string) {
  fireEvent.change(bar(), { target: { value: text } });
}

function submit() {
  fireEvent.submit(bar().form!);
}

function sendButton(locale: Locale): HTMLButtonElement {
  return screen.getByRole("button", { name: sellChat(locale).submit });
}

/** Words found to be about selling open the sell chat, whose first answer asks for the mileage. */
async function openSellChat(locale: Locale, requests: ReturnType<typeof holdRequests>) {
  const view = render(app(locale));
  type(FIRST_WORDS);
  submit();
  await requests.answerLast("/api/listing/listings/find", jsonResponse(200, { ...findAnswer(NOW, locale), intent: "sell" }));
  await requests.answerLast("/api/listing/sell/turns", jsonResponse(200, ASKS_MILEAGE));
  return view;
}

beforeEach(() => {
  // jsdom has no scrolling; the sell log brings each new line into view.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  ["he", "en"],
  ["en", "he"],
] as const)("Demo L, 061F: a language switch from %s to %s while selling", (from, to) => {
  it("keeps the sell chat, its log, the unsent words and the selling mark", async () => {
    const requests = holdRequests();
    const view = await openSellChat(from, requests);
    type(DRAFT);

    view.rerender(app(to));

    expect(screen.queryByText(BROWSING)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: sellChat(to).heading })).toBeInTheDocument();
    expect(screen.getByRole("log")).toHaveTextContent(FIRST_WORDS);
    expect(bar()).toHaveValue(DRAFT);
    expect(screen.getByTestId("selling")).toHaveTextContent("true");
    expect(requests.to("/api/listing/sell/turns")).toHaveLength(1);
  });

  it("keeps a message on its way locked, then shows its answer once with the same draft", async () => {
    const requests = holdRequests();
    const view = await openSellChat(from, requests);
    type(NEXT_WORDS);
    submit();

    view.rerender(app(to));
    expect(sendButton(to)).toBeDisabled();
    fireEvent.click(sendButton(to));
    expect(requests.to("/api/listing/sell/turns")).toHaveLength(2);
    expect(requests.to("/api/listing/sell/turns")[1].body).toMatchObject({ text: NEXT_WORDS, draft: { plate: PLATES.ok } });

    await requests.answerLast("/api/listing/sell/turns", jsonResponse(200, { ...ASKS_MILEAGE, missing: ["starting_price"] }));
    expect(screen.getByRole("log")).toHaveTextContent(NEXT_WORDS);
    expect(bar()).toHaveValue("");
    expect(sendButton(to)).toBeEnabled();
    expect(requests.to("/api/listing/listings/find")).toHaveLength(1);
  });

  it("shows a refusal on the new page and keeps the words", async () => {
    const requests = holdRequests();
    const view = await openSellChat(from, requests);
    type(NEXT_WORDS);
    submit();

    view.rerender(app(to));
    await requests.answerLast(
      "/api/listing/sell/turns",
      jsonResponse(503, { status: 503, code: "sell_unavailable", request_id: "r-1" }),
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(bar()).toHaveValue(NEXT_WORDS);
    expect(sendButton(to)).toBeEnabled();
  });

  it("keeps Create draft locked while the create waits, creates once and asks for the description once", async () => {
    const requests = holdRequests();
    const view = await openSellChat(from, requests);
    type(NEXT_WORDS);
    submit();
    await requests.answerLast("/api/listing/sell/turns", jsonResponse(200, READY));
    fireEvent.click(screen.getByRole("button", { name: sellForm(from).create }));

    view.rerender(app(to));
    const creating = screen.getByRole("button", { name: sellForm(to).creating });
    expect(creating).toBeDisabled();
    fireEvent.click(creating);
    expect(requests.to("/api/listing/listings")).toHaveLength(1);
    expect(requests.to("/api/listing/listings/text")).toHaveLength(1);

    await requests.answerLast("/api/listing/listings", jsonResponse(201, draftListing(NOW)));
    expect(screen.queryByRole("region", { name: sellChat(to).summary_heading })).not.toBeInTheDocument();
    expect(requests.to("/api/listing/listings")).toHaveLength(1);
  });
});

describe("Demo L, 061F: what the sell chat keeps, and for how long", () => {
  it("back to all auctions ends it, and a switch after that brings back nothing", async () => {
    const requests = holdRequests();
    const view = await openSellChat("he", requests);
    type(DRAFT);
    fireEvent.click(screen.getByRole("button", { name: (MESSAGES.he.find as Record<string, string>).back }));

    view.rerender(app("en"));
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(bar()).toHaveValue("");
    expect(screen.getByTestId("selling")).toHaveTextContent("false");
  });

  it("the logo starts an empty home page, and a late answer changes nothing", async () => {
    const requests = holdRequests();
    const view = await openSellChat("en", requests);
    type(NEXT_WORDS);
    submit();
    fireEvent.click(screen.getByRole("button", { name: "logo" }));

    view.rerender(app("he"));
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(bar()).toHaveValue("");
    await requests.answerLast("/api/listing/sell/turns", jsonResponse(200, READY));
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(screen.getByTestId("selling")).toHaveTextContent("false");
  });

  it("keeps words typed while a message is on its way when its answer comes", async () => {
    const requests = holdRequests();
    await openSellChat("en", requests);
    type(NEXT_WORDS);
    submit();
    type(DRAFT);

    await requests.answerLast("/api/listing/sell/turns", jsonResponse(200, { ...ASKS_MILEAGE, missing: ["starting_price"] }));
    expect(screen.getByRole("log")).toHaveTextContent(NEXT_WORDS);
    expect(bar()).toHaveValue(DRAFT);
  });

  it("keeps nothing for another account", async () => {
    const requests = holdRequests();
    const view = await openSellChat("en", requests);
    type(DRAFT);

    view.rerender(app("he", OTHER_SELLER));
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(bar()).toHaveValue("");
    expect(screen.queryByText(FIRST_WORDS)).not.toBeInTheDocument();
  });

  it("keeps nothing after logout", async () => {
    const requests = holdRequests();
    const view = await openSellChat("en", requests);
    type(DRAFT);

    view.rerender(app("he", null));
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(bar()).toHaveValue("");
  });
});

describe("061F: a step on its way when the seller goes back to all auctions", () => {
  const back = () => fireEvent.click(screen.getByRole("button", { name: (MESSAGES.en.find as Record<string, string>).back }));
  const refused = () => jsonResponse(503, { status: 503, code: "sell_unavailable", request_id: "r-1" });

  /** After back, the same first words open a new sell chat, whose first turn is held. */
  async function startNewChat(requests: ReturnType<typeof holdRequests>) {
    type(FIRST_WORDS);
    submit();
    await requests.answerLast("/api/listing/listings/find", jsonResponse(200, { ...findAnswer(NOW, "en"), intent: "sell" }));
  }

  it("a late answer leaves the browsing view and the words typed since", async () => {
    const requests = holdRequests();
    await openSellChat("en", requests);
    type(NEXT_WORDS);
    submit();
    back();
    type(DRAFT);

    await requests.answer("/api/listing/sell/turns", 1, jsonResponse(200, READY));
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
    expect(bar()).toHaveValue(DRAFT);
    expect(screen.getByTestId("selling")).toHaveTextContent("false");
  });

  it("a late refusal shows nothing and leaves the words typed since", async () => {
    const requests = holdRequests();
    await openSellChat("en", requests);
    type(NEXT_WORDS);
    submit();
    back();
    type(DRAFT);

    await requests.answer("/api/listing/sell/turns", 1, refused());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(bar()).toHaveValue(DRAFT);
  });

  it("a late answer stays out of the next chat and leaves its message locked", async () => {
    const requests = holdRequests();
    await openSellChat("en", requests);
    type(NEXT_WORDS);
    submit();
    back();
    await startNewChat(requests);

    await requests.answer("/api/listing/sell/turns", 1, jsonResponse(200, READY));
    expect(screen.getByRole("log")).not.toHaveTextContent(NEXT_WORDS);
    expect(sendButton("en")).toBeDisabled();

    await requests.answer("/api/listing/sell/turns", 2, jsonResponse(200, ASKS_MILEAGE));
    expect(screen.getByRole("log")).toHaveTextContent(FIRST_WORDS);
    expect(screen.getByRole("log")).not.toHaveTextContent(NEXT_WORDS);
    expect(sendButton("en")).toBeEnabled();
  });

  it("a late refusal of the first message leaves the next chat's words and shows nothing", async () => {
    const requests = holdRequests();
    render(app("en"));
    type(FIRST_WORDS);
    submit();
    await requests.answerLast("/api/listing/listings/find", jsonResponse(200, { ...findAnswer(NOW, "en"), intent: "sell" }));
    back();
    type(DRAFT);

    await requests.answer("/api/listing/sell/turns", 0, refused());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(bar()).toHaveValue(DRAFT);
  });

  /** A create on its way, then back, then a new chat ready to create its own draft. */
  async function createThenNewReadyChat(requests: ReturnType<typeof holdRequests>) {
    await openSellChat("en", requests);
    type(NEXT_WORDS);
    submit();
    await requests.answerLast("/api/listing/sell/turns", jsonResponse(200, READY));
    fireEvent.click(screen.getByRole("button", { name: sellForm("en").create }));
    back();
    await startNewChat(requests);
    await requests.answerLast("/api/listing/sell/turns", jsonResponse(200, READY));
  }

  it("a late create lands in no chat and leaves the next chat's Create draft free", async () => {
    const requests = holdRequests();
    await createThenNewReadyChat(requests);
    expect(screen.getByRole("button", { name: sellForm("en").create })).toBeEnabled();

    await requests.answer("/api/listing/listings", 0, jsonResponse(201, draftListing(NOW)));
    expect(screen.queryByText(sellChat("en").created)).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: sellChat("en").summary_heading })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: sellForm("en").create })).toBeEnabled();
  });

  it("a late refusal of a create shows nothing in the next chat", async () => {
    const requests = holdRequests();
    await createThenNewReadyChat(requests);
    fireEvent.click(screen.getByRole("button", { name: sellForm("en").create }));

    await requests.answer("/api/listing/listings", 0, refused());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: sellForm("en").creating })).toBeDisabled();
    expect(requests.to("/api/listing/listings")).toHaveLength(2);
  });
});
