import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES, QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { UserOut } from "@/lib/api/types";
import { findAnswer } from "../../../test/fixtures.mjs";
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

const NOW = Date.parse("2026-12-06T10:00:00Z");
const BROWSING = "the browsing view";
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };
const OTHER_BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000003", display_name: "Dana Buyer", locale: "he" };
const SENT = "family car under 80000";
const DRAFT = "with a sunroof";

afterEach(() => {
  vi.restoreAllMocks();
});

/** The logo's reset, as the header's link calls it. */
function LogoReset() {
  const { resetActiveView } = useConversation();
  return <button type="button" onClick={resetActiveView}>logo</button>;
}

/** The app's tree: the conversation at the root, and below it the language's subtree, which Next
 * remounts on a switch of language, as the key does here. */
function app(locale: Locale, { user = BUYER }: { user?: UserOut | null } = {}) {
  route.pathname = `/${locale}`;
  return (
    <SessionContext.Provider value={{ user, setUser: vi.fn() }}>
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

function bar(): HTMLInputElement {
  return document.querySelector("#chat-bar input")!;
}

function submitButton(locale: Locale): HTMLButtonElement {
  return screen.getByRole("button", { name: (MESSAGES[locale].find as Record<string, string>).submit });
}

function type(text: string) {
  fireEvent.change(bar(), { target: { value: text } });
}

function submit() {
  fireEvent.submit(bar().form!);
}

/** The find requests, held until the test answers each one. */
function holdSearches() {
  const answers: ((response: Response) => void)[] = [];
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(
    () => new Promise<Response>((resolve) => answers.push(resolve)),
  );
  return { fetchMock, answer: (index: number, response: Response) => act(async () => answers[index](response)) };
}

/** Searches in `from`, types the next words, and switches the page to `to` while the search waits. */
function searchThenSwitch(from: Locale, to: Locale) {
  const held = holdSearches();
  const view = render(app(from));
  type(SENT);
  submit();
  type(DRAFT);
  view.rerender(app(to));
  return { ...held, view };
}

describe.each([
  ["he", "en"],
  ["en", "he"],
] as const)("059J J4: a language switch on home from %s to %s while a search waits", (from, to) => {
  it("keeps the unsent draft and the lock, so a second search cannot go out", () => {
    const { fetchMock } = searchThenSwitch(from, to);

    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(bar()).toHaveValue(DRAFT);
    expect(submitButton(to)).toBeDisabled();
    fireEvent.click(submitButton(to));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the results once, keeps the draft and unlocks the bar for the next search", async () => {
    const { fetchMock, answer } = searchThenSwitch(from, to);

    await answer(0, jsonResponse(200, findAnswer(NOW, from)));
    expect(screen.queryByText(BROWSING)).not.toBeInTheDocument();
    expect(document.querySelectorAll("[data-filter]").length).toBeGreaterThan(0);
    expect(bar()).toHaveValue(DRAFT);
    expect(submitButton(to)).toBeEnabled();

    fireEvent.click(submitButton(to));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("unlocks after a failure, shows it, and keeps the draft", async () => {
    const { answer } = searchThenSwitch(from, to);

    await answer(0, jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "r-1" }));
    expect(submitButton(to)).toBeEnabled();
    expect(bar()).toHaveValue(DRAFT);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});

describe("059J J4: what the home bar keeps, and for how long", () => {
  it("keeps a draft typed with nothing on its way", () => {
    const view = render(app("he"));
    type(DRAFT);
    view.rerender(app("en"));
    expect(bar()).toHaveValue(DRAFT);
    view.rerender(app("he"));
    expect(bar()).toHaveValue(DRAFT);
  });

  it("puts the failed search's words back when nothing new was typed", async () => {
    const { answer } = holdSearches();
    const view = render(app("he"));
    type(SENT);
    submit();
    view.rerender(app("en"));
    expect(bar()).toHaveValue("");

    await answer(0, jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "r-1" }));
    expect(bar()).toHaveValue(SENT);
  });

  it("opens the sell chat on the new page when the search was about selling, sending its words once", async () => {
    const { fetchMock, answer } = holdSearches();
    const view = render(app("he"));
    type(SENT);
    submit();
    view.rerender(app("en"));

    await answer(0, jsonResponse(200, { ...findAnswer(NOW, "he"), intent: "sell" }));
    expect(screen.getByLabelText((MESSAGES.en.sell_chat as Record<string, string>).label)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ text: SENT });
  });

  it("asks a signed-out visitor to sign in on the new page and gives the words back", async () => {
    const { fetchMock, answer } = holdSearches();
    const view = render(app("he", { user: null }));
    type(SENT);
    submit();
    view.rerender(app("en", { user: null }));

    await answer(0, jsonResponse(200, { ...findAnswer(NOW, "he"), intent: "sell" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(bar()).toHaveValue(SENT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("starts empty and unlocked after the logo, and a late result changes nothing", async () => {
    const { answer } = holdSearches();
    const view = render(app("en"));
    type(SENT);
    submit();
    type(DRAFT);
    fireEvent.click(screen.getByRole("button", { name: "logo" }));
    view.rerender(app("he"));
    expect(bar()).toHaveValue("");
    expect(submitButton("he")).toBeEnabled();

    await answer(0, jsonResponse(200, findAnswer(NOW, "en")));
    expect(screen.getByText(BROWSING)).toBeInTheDocument();
  });

  it("keeps nothing for another account", () => {
    holdSearches();
    const view = render(app("en"));
    type(SENT);
    submit();
    type(DRAFT);

    view.rerender(app("he", { user: OTHER_BUYER }));
    expect(bar()).toHaveValue("");
    expect(submitButton("he")).toBeEnabled();
  });
});
