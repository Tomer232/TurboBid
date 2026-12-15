import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { TurnReply } from "@/components/conversation/TurnReply";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES, QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { CitationOut, QuestionOut, UserOut } from "@/lib/api/types";
import { comparedCarOf } from "@/lib/conversation";
import { CLAIMS_ANSWER, liveListing, question, SELLER } from "../../../test/fixtures.mjs";
import { jsonResponse } from "../../../test/render";
import { CarQuestions } from "./CarQuestions";
import { QuestionLanguageProvider } from "./QuestionLanguage";
import { QuestionsSection } from "./QuestionsSection";

// The address the router reports; the setup's fixed one cannot move between pages.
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
vi.mock("./useSellerSuggestions", () => ({ useSellerSuggestions: () => new Map() }));

const NOW = Date.parse("2026-12-05T10:00:00Z");
const LISTING = liveListing(NOW);
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };
const OTHER_BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000003", display_name: "Dana Buyer", locale: "he" };
const SENT = "Were there claims?";
const DRAFT = "Is there a lien on the car?";

afterEach(() => {
  vi.restoreAllMocks();
});

/** The app's tree: the conversation at the root, and below it the language's subtree, which Next
 * remounts on a switch of language, as the key does here. `onCar` false shows another page;
 * `loading` keeps the car's address while its page is not on screen yet, as during a switch. */
function app(
  locale: Locale,
  {
    user = BUYER,
    onCar = true,
    loading = false,
    chat = false,
  }: { user?: UserOut | null; onCar?: boolean; loading?: boolean; chat?: boolean } = {},
) {
  route.pathname = onCar ? `/${locale}/listings/${LISTING.id}` : `/${locale}`;
  return (
    <SessionContext.Provider value={{ user, setUser: vi.fn() }}>
      <ConversationProvider>
        <NextIntlClientProvider key={locale} locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
          <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>
            {chat && <Chat />}
            {onCar && !loading && (
              <CarQuestions listingId={LISTING.id} sellerId={SELLER.id} live initialQuestions={[]} car={comparedCarOf(LISTING, "Mazda 3")}>
                <QuestionsSection sellerId={SELLER.id} documents={LISTING.documents} facts={LISTING.facts} />
              </CarQuestions>
            )}
          </QuestionLanguageProvider>
        </NextIntlClientProvider>
      </ConversationProvider>
    </SessionContext.Provider>
  );
}

/** The conversation's replies, as the chat pane shows them, and a way to bring the chat pane forward. */
function Chat() {
  const { turns, pane, setPane } = useConversation();
  return (
    <div data-testid="chat" data-pane={pane}>
      <button type="button" onClick={() => setPane("chat")}>
        chat pane
      </button>
      {turns.map((turn) => (
        <TurnReply key={turn.id} turn={turn} onRestore={vi.fn()} />
      ))}
    </div>
  );
}

function words(locale: Locale) {
  return MESSAGES[locale].questions as Record<string, string>;
}

function input(locale: Locale): HTMLInputElement {
  return screen.getByLabelText(words(locale).ask_label);
}

function askButton(locale: Locale): HTMLButtonElement {
  return screen.getByRole("button", { name: words(locale).ask_submit });
}

function type(locale: Locale, text: string) {
  fireEvent.change(input(locale), { target: { value: text } });
}

function submit(locale: Locale) {
  fireEvent.submit(input(locale).form!);
}

/** The question POSTs, held until the test answers each one. */
function holdQuestions() {
  const answers: ((response: Response) => void)[] = [];
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(
    () => new Promise<Response>((resolve) => answers.push(resolve)),
  );
  return { fetchMock, answer: (index: number, response: Response) => act(async () => answers[index](response)) };
}

function answered(): QuestionOut {
  return question({ id: "9e000000-0000-4000-8000-0000000000aa", text: SENT, language: "en", createdAt: new Date(NOW).toISOString(), status: "answered", sentences: CLAIMS_ANSWER });
}

function listedQuestions(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("li[data-question-status]")];
}

/** Sends a question in `from`, types the next one, and switches the page to `to` while it waits. */
function askThenSwitch(from: Locale, to: Locale) {
  const held = holdQuestions();
  const view = render(app(from));
  type(from, SENT);
  submit(from);
  type(from, DRAFT);
  view.rerender(app(to));
  return { ...held, view };
}

describe.each([
  ["he", "en"],
  ["en", "he"],
] as const)("059J J4: a language switch from %s to %s while a question waits", (from, to) => {
  it("keeps the unsent draft and the lock, so a second question cannot go out", () => {
    const { fetchMock } = askThenSwitch(from, to);

    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(input(to)).toHaveValue(DRAFT);
    expect(askButton(to)).toBeDisabled();
    expect(input(to).form).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent(words(to).asking);

    fireEvent.click(askButton(to));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lands the reply once on the new page, keeps the draft and unlocks the bar for the next question", async () => {
    const { fetchMock, answer } = askThenSwitch(from, to);

    await answer(0, jsonResponse(201, answered()));
    expect(listedQuestions()).toHaveLength(1);
    expect(listedQuestions()[0]).toHaveTextContent(SENT);
    expect(input(to)).toHaveValue(DRAFT);
    expect(askButton(to)).toBeEnabled();
    expect(input(to).form).toHaveAttribute("aria-busy", "false");

    fireEvent.click(askButton(to));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ text: DRAFT });
  });

  it("unlocks after a refusal and keeps the bar's text", async () => {
    const { answer } = askThenSwitch(from, to);

    await answer(0, jsonResponse(503, { status: 503, code: "service_unavailable", request_id: "r-1" }));
    expect(askButton(to)).toBeEnabled();
    expect(input(to)).toHaveValue(DRAFT);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});

describe("059J J4: what the bar keeps, and for how long", () => {
  it("empties the bar of the sent question once answered, when nothing new was typed", async () => {
    const { answer } = holdQuestions();
    const view = render(app("he"));
    type("he", SENT);
    submit("he");
    view.rerender(app("en"));
    expect(input("en")).toHaveValue(SENT);

    await answer(0, jsonResponse(201, answered()));
    expect(input("en")).toHaveValue("");
  });

  it("starts empty and unlocked on a later visit to the car, and a reply to the earlier one shows nowhere", async () => {
    const { answer } = holdQuestions();
    const view = render(app("en"));
    type("en", SENT);
    submit("en");
    type("en", DRAFT);

    view.rerender(app("en", { onCar: false }));
    view.rerender(app("en"));
    expect(input("en")).toHaveValue("");
    expect(askButton("en")).toBeEnabled();

    await answer(0, jsonResponse(201, answered()));
    expect(listedQuestions()).toHaveLength(0);
  });

  it("keeps nothing for another account", () => {
    holdQuestions();
    const view = render(app("en"));
    type("en", SENT);
    submit("en");
    type("en", DRAFT);

    view.rerender(app("he", { user: OTHER_BUYER }));
    expect(input("he")).toHaveValue("");
    expect(askButton("he")).toBeEnabled();
  });
});

// ---------- spec 063B: a catalog answer, and replies that never show ----------

const ROOF_QUESTION = "Does this Polo GTI have a sunroof?";
const ROOF_STATEMENT = "The registry lists Sunroof (roof window) for this model and year.";
const ROOF_CAVEAT = "A catalog flag describes standard equipment for this model and year. It cannot confirm the equipment on this car or that it works. A missing flag proves nothing.";
// A derived catalog fact: its id is in no fact list the page has.
const ROOF_FACT = "fact:5b2c1f0e-0000-5000-8000-0000000000f1";

function catalogCitation(quote: string): CitationOut {
  return { source_id: ROOF_FACT, kind: "fact", scope: "model", quote, document_id: null, document_type: null, page: null };
}

function roofAnswer(): QuestionOut {
  return question({
    id: "9e000000-0000-4000-8000-0000000000bb",
    text: ROOF_QUESTION,
    language: "en",
    createdAt: new Date(NOW).toISOString(),
    status: "answered",
    sentences: [ROOF_STATEMENT, ROOF_CAVEAT].map((text) => ({ text, citations: [catalogCitation(text)] })),
    asker: BUYER,
  });
}

function askRoofThenSwitch(from: Locale, to: Locale) {
  const held = holdQuestions();
  const view = render(app(from));
  type(from, ROOF_QUESTION);
  submit(from);
  type(from, DRAFT);
  view.rerender(app(to));
  return { ...held, view };
}

describe.each([
  ["en", "he"],
  ["he", "en"],
] as const)("063B B5: a delayed catalog answer across a switch from %s to %s", (from, to) => {
  it("is sent once, shows once with its registry quote and model scope, and keeps the new draft", async () => {
    const { fetchMock, answer } = askRoofThenSwitch(from, to);

    await answer(0, jsonResponse(201, roofAnswer()));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(listedQuestions()).toHaveLength(1);
    expect(screen.getAllByTestId("answer-card")).toHaveLength(1);
    expect(listedQuestions()[0]).toHaveTextContent(ROOF_STATEMENT);
    expect(listedQuestions()[0].querySelector("[data-scope='model']")).not.toBeNull();
    expect(input(to)).toHaveValue(DRAFT);
    expect(askButton(to)).toBeEnabled();
  });

  it("ends a failure in one alert, sends nothing more and keeps the new draft", async () => {
    const { fetchMock, answer } = askRoofThenSwitch(from, to);

    await answer(0, jsonResponse(503, { status: 503, code: "ai_unavailable", request_id: "r-2" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(listedQuestions()).toHaveLength(0);
    expect(input(to)).toHaveValue(DRAFT);
    expect(askButton(to)).toBeEnabled();
  });
});

const ERRORS = MESSAGES.en.errors as Record<string, string>;
// The server's clock when it lists the questions, 40 s after the send: the send was at NOW - 1 s
// on the server's clock, and the stored question, stamped NOW, came 1 s after it.
const LISTED_AT = NOW + 39_000;

/** The published list as the server sends it, with its `Date` header unless `dated` is false. */
function listResponse(items: unknown, { dated = true }: { dated?: boolean } = {}): Response {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (dated) headers.Date = new Date(LISTED_AT).toUTCString();
  return new Response(JSON.stringify({ items, page: 1, page_size: 20, total: Array.isArray(items) ? items.length : 0 }), { status: 200, headers });
}

/** Sends the roof question, lets the 40 s ask wait run out and leaves the list read pending. */
async function askUntilTheWaitRunsOut() {
  const held = holdQuestions();
  const view = render(app("en"));
  type("en", ROOF_QUESTION);
  submit("en");
  await act(async () => {
    vi.advanceTimersByTime(40_000);
  });
  return { ...held, view };
}

function expectUnconfirmed(fetchMock: ReturnType<typeof holdQuestions>["fetchMock"]) {
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("alert")).toHaveTextContent(ERRORS.answer_unconfirmed);
  expect(screen.queryByTestId("answer-card")).toBeNull();
  expect(input("en")).toHaveValue(ROOF_QUESTION);
  expect(askButton("en")).toBeEnabled();
}

describe("063B: after no reply within the wait, the bar checks the published list once", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the question this attempt stored instead of asking again", async () => {
    const { fetchMock, answer } = await askUntilTheWaitRunsOut();
    await answer(1, listResponse([roofAnswer()]));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]?.method).toBeUndefined();
    expect(screen.getAllByTestId("answer-card")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input("en")).toHaveValue("");
    expect(askButton("en")).toBeEnabled();
  });

  it("gives up on a list that never comes and unlocks the bar with the draft kept", async () => {
    const { fetchMock } = await askUntilTheWaitRunsOut();
    expect(askButton("en")).toBeDisabled();

    await act(async () => {
      vi.advanceTimersByTime(8_000);
    });

    expectUnconfirmed(fetchMock);
    expect((fetchMock.mock.calls[1][1] as RequestInit).signal?.aborted).toBe(true);
  });

  it.each([
    ["an identical question asked five minutes earlier", () => [{ ...roofAnswer(), created_at: new Date(NOW - 300_000).toISOString() }]],
    ["an identical question answered a second before the send", () => [{ ...roofAnswer(), created_at: new Date(NOW - 2_000).toISOString() }]],
    ["a fresh question next to one asked a second before the send", () => [roofAnswer(), { ...roofAnswer(), id: "9e000000-0000-4000-8000-0000000000bd", created_at: new Date(NOW - 2_000).toISOString() }]],
    ["a seller's reply to an identical question a second before the send", () => [{ ...roofAnswer(), status: "answered_by_seller", sentences: [], created_at: new Date(NOW - 2_000).toISOString() }]],
    ["an identical question stamped after the list", () => [{ ...roofAnswer(), created_at: new Date(LISTED_AT + 60_000).toISOString() }]],
    ["an identical question from another buyer", () => [{ ...roofAnswer(), asker_id: OTHER_BUYER.id }]],
    ["an identical question on another car", () => [{ ...roofAnswer(), listing_id: "0b000000-0000-4000-8000-0000000000ff" }]],
    ["two fresh identical questions", () => [roofAnswer(), { ...roofAnswer(), id: "9e000000-0000-4000-8000-0000000000bc" }]],
    ["a fresh question still waiting for the seller", () => [{ ...roofAnswer(), status: "pending", sentences: [] }]],
    ["a fresh answered question with no words", () => [{ ...roofAnswer(), sentences: [] }]],
    ["a fresh answered question with a blank sentence", () => [{ ...roofAnswer(), sentences: [{ text: " ", citations: [] }] }]],
    ["a list that is not a list", () => "not a list"],
  ])("reads %s as unconfirmed", async (_, items) => {
    const { fetchMock, answer } = await askUntilTheWaitRunsOut();
    await answer(1, listResponse(items()));

    expectUnconfirmed(fetchMock);
  });

  it("reads a fresh question as unconfirmed when the list carries no server time", async () => {
    const { fetchMock, answer } = await askUntilTheWaitRunsOut();
    await answer(1, listResponse([roofAnswer()], { dated: false }));

    expectUnconfirmed(fetchMock);
  });

  it("reads a body that is not JSON as unconfirmed", async () => {
    const { fetchMock, answer } = await askUntilTheWaitRunsOut();
    await answer(1, new Response("<html>", { status: 200, headers: { Date: new Date(LISTED_AT).toUTCString() } }));

    expectUnconfirmed(fetchMock);
  });

  it("shows nothing on a later visit when the buyer left while the list was read", async () => {
    const { view, answer } = await askUntilTheWaitRunsOut();
    view.rerender(app("en", { onCar: false }));
    view.rerender(app("en"));
    expect(input("en")).toHaveValue("");
    expect(askButton("en")).toBeEnabled();

    await answer(1, listResponse([roofAnswer()]));

    expect(listedQuestions()).toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(askButton("en")).toBeEnabled();
  });
});

describe.each([
  ["narrow", false, "page"],
  ["wide", true, "chat"],
] as const)("063B B5: the sources link of a catalog answer after a switch, on a %s screen", (_, wide, paneAfter) => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("leads to the stored question with its registry quote, though its fact is in no fact list", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: wide, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { answer } = holdQuestions();
    const view = render(app("en", { chat: true }));
    type("en", ROOF_QUESTION);
    submit("en");
    view.rerender(app("he", { chat: true }));
    await answer(0, jsonResponse(201, roofAnswer()));
    fireEvent.click(screen.getByRole("button", { name: "chat pane" }));
    expect(LISTING.facts.some((fact) => `fact:${fact.id}` === ROOF_FACT)).toBe(false);

    const link = within(screen.getByTestId("chat")).getByRole("link", { name: words("he").see_in_list });
    expect(link.getAttribute("href")).toContain(`/listings/${LISTING.id}#question-${roofAnswer().id}`);
    await act(async () => {
      fireEvent.click(link);
    });

    expect(screen.getByTestId("chat")).toHaveAttribute("data-pane", paneAfter);
    const shown = document.activeElement as HTMLElement;
    expect(shown.id).toBe(`question-${roofAnswer().id}`);
    expect(shown).toHaveTextContent(ROOF_STATEMENT);
    expect(shown.querySelector("[data-scope='model']")).not.toBeNull();
  });
});

describe("063B: no question ends in silence", () => {
  it("shows a reply that came back while the page was between two languages once the new page is up", async () => {
    const { answer } = holdQuestions();
    const view = render(app("en"));
    type("en", ROOF_QUESTION);
    submit("en");
    view.rerender(app("he", { loading: true }));

    await answer(0, jsonResponse(201, roofAnswer()));
    view.rerender(app("he"));

    expect(screen.getAllByTestId("answer-card")).toHaveLength(1);
    expect(listedQuestions()).toHaveLength(1);
    expect(askButton("he")).toBeEnabled();
  });

  it("reads an answered reply with no words as unconfirmed, finds nothing stored and lets the buyer ask again", async () => {
    const { fetchMock, answer } = holdQuestions();
    render(app("en"));
    type("en", ROOF_QUESTION);
    submit("en");

    await answer(0, jsonResponse(201, { ...roofAnswer(), sentences: [] }));
    await answer(1, jsonResponse(200, { items: [], page: 1, page_size: 20, total: 0 }));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain(`/listings/${LISTING.id}/questions`);
    expect(fetchMock.mock.calls[1][1]?.method).toBeUndefined();
    expect(screen.getByRole("alert")).toHaveTextContent((MESSAGES.en.errors as Record<string, string>).answer_unconfirmed);
    expect(screen.queryByTestId("answer-card")).toBeNull();
    expect(input("en")).toHaveValue(ROOF_QUESTION);
    expect(askButton("en")).toBeEnabled();
  });

  it.each(["Does it have one?", "יש לו כזה?"])("asks which feature %s means and sends nothing", (text) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    render(app("en"));
    type("en", text);
    submit("en");

    expect(screen.getByRole("alert")).toHaveTextContent(words("en").clarify_feature);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(input("en")).toHaveValue(text);
  });

  it("after a hard reload shows only the stored question, its registry quote and the model badge", () => {
    render(
      <SessionContext.Provider value={{ user: null, setUser: vi.fn() }}>
        <NextIntlClientProvider locale="he" messages={MESSAGES.he} timeZone={TIME_ZONE}>
          <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>
            <CarQuestions listingId={LISTING.id} sellerId={SELLER.id} live initialQuestions={[roofAnswer()]} car={comparedCarOf(LISTING, "Polo")}>
              <QuestionsSection sellerId={SELLER.id} documents={LISTING.documents} facts={LISTING.facts} />
            </CarQuestions>
          </QuestionLanguageProvider>
        </NextIntlClientProvider>
      </SessionContext.Provider>,
    );

    const [listed] = listedQuestions();
    expect(listedQuestions()).toHaveLength(1);
    expect(listed).toHaveTextContent(ROOF_STATEMENT);
    expect(listed.querySelector("[data-scope='model']")).not.toBeNull();
  });
});
