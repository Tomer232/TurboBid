import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { HomeLink } from "@/components/header/HomeLink";
import { MainNav } from "@/components/header/MainNav";
import { HomeSearch } from "@/components/home/HomeSearch";
import type { UserOut } from "@/lib/api/types";
import { findAnswer, USERS } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { ConversationProvider, useConversation } from "./ConversationProvider";
import { ConversationShell } from "./ConversationShell";
import type { WorkspaceEvent } from "./workspace-events";

// 065A: the first buyer message opens the conversation beside the results at once, announced
// before the layout changes; Sell, Buy, double Enter and late replies never add or bring back turns.

const NOW = Date.parse("2026-12-06T10:00:00Z");
const BROWSING = "the browsing view";
const FIND_PATH = "/api/listing/listings/find";
const [SELLER] = USERS as UserOut[];

interface Heard {
  event: WorkspaceEvent;
  conversationShown: boolean;
}

function Listener({ heard }: { heard: Heard[] }) {
  const { workspace } = useConversation();
  useEffect(
    () => workspace.subscribe((event) => heard.push({ event, conversationShown: !!document.querySelector('[data-testid="conversation"]') })),
    [workspace, heard],
  );
  return null;
}

function renderApp(heard: Heard[] = [], locale: "en" | "he" = "en") {
  return renderInApp(
    <ConversationProvider>
      <Listener heard={heard} />
      <HomeLink className="">TurboBid</HomeLink>
      <MainNav />
      <ConversationShell>
        <HomeSearch>
          <p>{BROWSING}</p>
        </HomeSearch>
      </ConversationShell>
    </ConversationProvider>,
    { locale, user: SELLER },
  );
}

function bar(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>("#chat-bar input")!;
}

function turns(): Element[] {
  return [...document.querySelectorAll('[data-testid="conversation"] li[data-turn]')];
}

function findCalls(): number {
  return fetch.mock.calls.filter(([url]) => String(url).endsWith(FIND_PATH)).length;
}

/** jsdom cannot navigate; the window hears the click after React has. */
function clickLink(name: string) {
  window.addEventListener("click", (event) => event.preventDefault(), { once: true });
  fireEvent.click(screen.getByRole("link", { name }));
}

let fetch: MockInstance<typeof globalThis.fetch>;
let wide = true;

beforeEach(() => {
  wide = true;
  vi.stubGlobal("matchMedia", () => ({ matches: wide, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  fetch = vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise<Response>(() => {}));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("065A: the first buyer turn", () => {
  it.each(["en", "he"] as const)("A1: opens the conversation with one pending turn while the results stay, before any reply, in %s", async (locale) => {
    renderApp([], locale);
    await userEvent.type(bar(), "family car{Enter}");

    expect(screen.getByTestId("conversation")).toBeVisible();
    expect(turns()).toHaveLength(1);
    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(findCalls()).toBe(1);
  });

  it("A1: on a narrow screen it keeps the results on their pane, with the switch to the chat", async () => {
    wide = false;
    renderApp();
    await userEvent.type(bar(), "family car{Enter}");

    expect(screen.getByRole("group", { name: "Show" })).toBeVisible();
    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(turns()).toHaveLength(1);
  });

  it("A1: is announced with a unique turn id and the view generation before the layout changes", async () => {
    const heard: Heard[] = [];
    renderApp(heard);
    await userEvent.type(bar(), "family car{Enter}");
    clickLink("TurboBid");
    await userEvent.type(bar(), "sports car{Enter}");

    const submits = heard.filter(({ event }) => event.kind === "submit");
    expect(submits.map(({ event }) => event.kind === "submit" && [event.words, event.viewGeneration])).toEqual([
      ["family car", 0],
      ["sports car", 1],
    ]);
    expect(submits[0].conversationShown).toBe(false);
    const ids = submits.map(({ event }) => event.kind === "submit" && event.turnId);
    expect(new Set(ids).size).toBe(2);
    expect(heard.find(({ event }) => event.kind === "buy")?.event).toEqual({ kind: "buy", viewGeneration: 1 });
  });

  it("A2: a second Enter before the bar locks sends one search and adds one turn", async () => {
    renderApp();
    fireEvent.change(bar(), { target: { value: "family car" } });
    const form = bar().closest("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });

    expect(findCalls()).toBe(1);
    expect(turns()).toHaveLength(1);
  });

  it("A1: a failure keeps the words in the bar, and sending them again retries", async () => {
    fetch.mockResolvedValue(jsonResponse(503, { status: 503, code: "find_unavailable", request_id: "r-1" }));
    renderApp();
    await userEvent.type(bar(), "family car{Enter}");

    expect(screen.getByRole("alert")).toBeVisible();
    expect(bar()).toHaveValue("family car");
    fetch.mockResolvedValue(jsonResponse(200, findAnswer(NOW, "en")));
    await userEvent.type(bar(), "{Enter}");
    expect(findCalls()).toBe(2);
    expect(bar()).toHaveValue("");
  });

  it("A2: a reply that arrives after Sell neither shows its cars nor adds a turn", async () => {
    let answer!: (response: Response) => void;
    fetch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    renderApp();
    await userEvent.type(bar(), "family car{Enter}");

    clickLink("Sell");
    await act(async () => answer(jsonResponse(200, findAnswer(NOW, "en"))));
    expect(screen.queryByText(BROWSING)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Back to all auctions" }));

    expect(screen.getByText(BROWSING)).toBeVisible();
    expect(document.querySelectorAll(':not([data-testid="conversation"]) [data-filter]:not([data-testid="conversation"] *)')).toHaveLength(0);
    expect(document.querySelectorAll("li[data-turn]")).toHaveLength(1);
  });

  it("A2: Sell frees the bar at once; after Back a new search stays locked though the old reply settles first", async () => {
    const replies: ((response: Response) => void)[] = [];
    fetch.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
    renderApp();
    await userEvent.type(bar(), "family car{Enter}");
    expect(screen.getByRole("button", { name: "Find" })).toBeDisabled();

    clickLink("Sell");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Attach a photo of the plate or the vehicle licence" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Take a photo" })).toBeEnabled();
    await userEvent.type(bar(), "x");
    expect(bar()).toHaveValue("x");

    await userEvent.click(screen.getByRole("button", { name: "Back to all auctions" }));
    expect(screen.getByRole("button", { name: "Find" })).toBeEnabled();
    await userEvent.clear(bar());
    await userEvent.type(bar(), "sports car{Enter}");
    expect(replies).toHaveLength(2);

    await act(async () => replies[0](jsonResponse(200, findAnswer(NOW, "en"))));
    expect(screen.getByRole("button", { name: "Find" })).toBeDisabled();
    expect(document.querySelectorAll('main [data-filter], [data-filter]:not([data-testid="conversation"] *)')).toHaveLength(0);
    await userEvent.type(bar(), "red car{Enter}");
    expect(replies).toHaveLength(2);

    await act(async () => replies[1](jsonResponse(200, findAnswer(NOW, "en"))));
    expect(screen.getByRole("button", { name: "Find" })).toBeEnabled();
    expect(document.querySelectorAll('[data-filter]:not([data-testid="conversation"] *)').length).toBeGreaterThan(0);
  });

  it("A2: a late reply about selling, after Sell, sends nothing more to the sell chat", async () => {
    let answer!: (response: Response) => void;
    fetch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    renderApp();
    await userEvent.type(bar(), "I want to sell my car{Enter}");

    clickLink("Sell");
    await act(async () => answer(jsonResponse(200, { ...findAnswer(NOW, "en"), intent: "sell" })));

    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(fetch.mock.calls.filter(([url]) => !String(url).endsWith(FIND_PATH))).toHaveLength(0);
  });

  it("A2: words found to be about selling reach the sell chat once, and leave no buyer turn", async () => {
    const heard: Heard[] = [];
    fetch.mockResolvedValueOnce(jsonResponse(200, { ...findAnswer(NOW, "en"), intent: "sell" }));
    renderApp(heard);
    await userEvent.type(bar(), "I want to sell my car{Enter}");

    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(heard.filter(({ event }) => event.kind === "sell").map(({ event }) => event)).toEqual([
      { kind: "sell", words: "I want to sell my car" },
    ]);
    const sent = fetch.mock.calls.filter(([url]) => !String(url).endsWith(FIND_PATH));
    expect(sent).toHaveLength(1);
    expect(document.querySelector('[data-testid="conversation"]')).toBeNull();
  });
});
