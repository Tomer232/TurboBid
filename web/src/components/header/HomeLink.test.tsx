import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import { ConversationShell } from "@/components/conversation/ConversationShell";
import { HomeSearch } from "@/components/home/HomeSearch";
import type { UserOut } from "@/lib/api/types";
import type { SearchTurn } from "@/lib/conversation";
import { findAnswer, USERS } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { HomeLink } from "./HomeLink";

type FetchMock = MockInstance<typeof globalThis.fetch>;

// Spec 059A: the logo resets the buyer's active view, never the conversation itself.

const NOW = Date.parse("2026-12-06T10:00:00Z");
const BROWSING = "the browsing view";
const [SELLER] = USERS as UserOut[];
const LOGO = "TurboBid";

/** The turns as the conversation holds them, and a way to ask for a search back. */
function ConversationProbe() {
  const { turns, open, restoreSearch } = useConversation();
  const searches = turns.filter((turn): turn is SearchTurn => turn.kind === "search");
  return (
    <>
      <output data-testid="turns">{searches.map((turn) => `${turn.text}:${turn.status}`).join(",")}</output>
      <output data-testid="open">{String(open)}</output>
      {searches[0] && (
        <button type="button" onClick={() => restoreSearch(searches[0])}>
          restore first
        </button>
      )}
    </>
  );
}

/** The home page, or another page while `home` is false. */
function App({ initiallyHome = true }: { initiallyHome?: boolean }) {
  const [home, setHome] = useState(initiallyHome);
  return (
    <ConversationProvider>
      <HomeLink className="">{LOGO}</HomeLink>
      <ConversationProbe />
      <button type="button" onClick={() => setHome(!home)}>
        {home ? "leave home" : "open home"}
      </button>
      <ConversationShell>
        {home && (
          <HomeSearch>
            <p>{BROWSING}</p>
          </HomeSearch>
        )}
      </ConversationShell>
    </ConversationProvider>
  );
}

function renderApp(options: { locale?: "he" | "en"; user?: UserOut | null; initiallyHome?: boolean } = {}) {
  return renderInApp(<App initiallyHome={options.initiallyHome} />, { locale: options.locale, user: options.user });
}

function bar(): HTMLInputElement {
  return document.querySelector("#chat-bar input")!;
}

async function find(text: string) {
  await userEvent.type(bar(), `${text}{Enter}`);
}

/** A find request that answers only when the test says so. */
function deferredFind(fetch: FetchMock) {
  let answer!: (response: Response) => void;
  fetch.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
  return (response: Response) => act(async () => answer(response));
}

function clickLogo(init: MouseEventInit = {}) {
  const link = screen.getByRole("link", { name: LOGO });
  // jsdom cannot navigate; the link's own navigation is Next's and is covered end to end. The
  // window hears the click after React has.
  window.addEventListener("click", (event) => event.preventDefault(), { once: true });
  fireEvent.click(link, init);
}

function requestsAfter(fetch: FetchMock, start: number): string[] {
  return fetch.mock.calls.slice(start).map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`);
}

let fetch: FetchMock;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = vi.fn();
  fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, findAnswer(NOW, "en")));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("059A HR-1, A1: the logo opens a clean home page", () => {
  it.each(["en", "he"] as const)("clears the results and keeps the turns, with no request, in %s", async (locale) => {
    renderApp({ locale });
    await find("sports car");
    await find("under 80k");
    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(screen.getByTestId("open")).toHaveTextContent("true");
    const before = fetch.mock.calls.length;

    clickLogo();

    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(screen.getByTestId("turns")).toHaveTextContent("sports car:found,under 80k:found");
    expect(screen.getByTestId("open")).toHaveTextContent("false");
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0 });
    expect(requestsAfter(fetch, before)).toEqual([]);
  });

  it("is idempotent on the home page and leaves an unrelated next search without the old match", async () => {
    renderApp();
    await find("sports car");
    clickLogo();
    clickLogo();
    expect(screen.getByText(BROWSING)).toBeVisible();

    await find("under 80k");
    const last = fetch.mock.calls.at(-1)!;
    expect(JSON.parse(String(last[1]?.body))).toEqual({ text: "under 80k" });
    // The logo's collapse lasts until the buyer's next turn; then the usual rule opens the chat.
    expect(screen.getByTestId("open")).toHaveTextContent("true");
  });

  it("drops the bar's notice and draft", async () => {
    fetch.mockResolvedValueOnce(jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "offline" }));
    renderApp();
    await find("sports car");
    expect(screen.getByRole("alert")).toBeVisible();
    await userEvent.type(bar(), "half typed");

    clickLogo();

    expect(screen.queryByRole("alert")).toBeNull();
    expect(bar()).toHaveValue("");
  });
});

describe("059A HR-2: only a plain click in this tab resets", () => {
  it.each([
    ["ctrl", { ctrlKey: true }],
    ["meta", { metaKey: true }],
    ["shift", { shiftKey: true }],
    ["middle button", { button: 1 }],
  ])("a %s click leaves the results alone", async (_name, init) => {
    renderApp();
    await find("sports car");
    clickLogo(init);
    expect(screen.queryByText(BROWSING)).toBeNull();
  });

  it("links to the home page itself", () => {
    renderApp();
    expect(screen.getByRole("link", { name: LOGO })).toHaveAttribute("href", "/en");
  });

  it("an earlier search can still be opened from the history after the logo", async () => {
    renderApp();
    await find("sports car");
    clickLogo();
    const before = fetch.mock.calls.length;

    await userEvent.click(screen.getByRole("button", { name: "restore first" }));

    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(fetch.mock.calls.length).toBe(before + 1);
  });
});

describe("059A HR-3, A3: a late reply after the logo settles its turn only", () => {
  it.each(["en", "he"] as const)("a late success does not bring the results back, in %s", async (locale) => {
    renderApp({ locale });
    const answer = deferredFind(fetch);
    await find("sports car");

    clickLogo();
    await answer(jsonResponse(200, findAnswer(NOW, locale)));

    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(screen.getByTestId("turns")).toHaveTextContent("sports car:found");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(bar());
  });

  it("a late failure shows no error and keeps no draft", async () => {
    renderApp();
    const answer = deferredFind(fetch);
    await find("sports car");

    clickLogo();
    await answer(jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "offline" }));

    expect(screen.queryByRole("alert")).toBeNull();
    expect(bar()).toHaveValue("");
    expect(screen.getByTestId("turns")).toHaveTextContent("sports car:failed");
  });

  it("a late sell intent does not open the sell chat or send its first message", async () => {
    renderApp({ user: SELLER });
    const answer = deferredFind(fetch);
    await find("I want to sell my car");

    clickLogo();
    await answer(jsonResponse(200, { ...findAnswer(NOW, "en"), intent: "sell" }));

    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("turns")).toHaveTextContent("");
  });

  it("a restore in flight does not show when it answers after the logo", async () => {
    renderApp();
    await find("sports car");
    clickLogo();
    const answer = deferredFind(fetch);
    await userEvent.click(screen.getByRole("button", { name: "restore first" }));

    clickLogo();
    await answer(jsonResponse(200, findAnswer(NOW, "en")));

    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("a restore asked for on another page is forgotten when the logo comes first", async () => {
    renderApp();
    await find("sports car");
    await userEvent.click(screen.getByRole("button", { name: "leave home" }));
    await userEvent.click(screen.getByRole("button", { name: "restore first" }));

    clickLogo();
    await userEvent.click(screen.getByRole("button", { name: "open home" }));

    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("the logo on another page leaves home clean when it opens", async () => {
    renderApp();
    await find("sports car");
    await userEvent.click(screen.getByRole("button", { name: "leave home" }));

    clickLogo();
    await userEvent.click(screen.getByRole("button", { name: "open home" }));

    expect(screen.getByText(BROWSING)).toBeVisible();
  });
});

describe("059A A4: the logo changes nothing saved", () => {
  it("ends the sell view without a request; the saved draft stays on the server", async () => {
    fetch.mockResolvedValueOnce(jsonResponse(200, { ...findAnswer(NOW, "en"), intent: "sell" }));
    fetch.mockReturnValueOnce(new Promise<Response>(() => {}));
    renderApp({ user: SELLER });
    await find("I want to sell my car");
    expect(screen.queryByText(BROWSING)).toBeNull();
    const before = fetch.mock.calls.length;

    clickLogo();

    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(requestsAfter(fetch, before)).toEqual([]);
  });
});
