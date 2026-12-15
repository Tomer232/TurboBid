import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionContext } from "@/components/session/SessionProvider";
import { MESSAGES } from "@/i18n/messages";
import type { UserOut } from "@/lib/api/types";
import { USERS } from "../../../test/fixtures.mjs";
import { ConversationProvider, newTurnId, useConversation } from "./ConversationProvider";

/** Adds a search turn on a click and shows how many turns the conversation holds. */
function TurnCounter() {
  const { turns, addTurn } = useConversation();
  function add() {
    addTurn({ kind: "search", id: newTurnId(), text: "sports car", status: "found", searchText: "sports car", previousMatch: null, filters: {}, count: 1 });
  }
  return (
    <button type="button" onClick={add}>
      {turns.length}
    </button>
  );
}

const [SELLER, BUYER] = USERS as UserOut[];

function app(user: UserOut | null) {
  return (
    <NextIntlClientProvider locale="en" messages={MESSAGES.en}>
      <SessionContext.Provider value={{ user, setUser: vi.fn() }}>
        <ConversationProvider>
          <TurnCounter />
        </ConversationProvider>
      </SessionContext.Provider>
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});

describe("spec 049 §4: the conversation belongs to one account in one tab", () => {
  it("starts again when the account signs out or another one signs in", () => {
    const { rerender } = render(app(BUYER));
    fireEvent.click(screen.getByRole("button"));
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveTextContent("2");

    rerender(app(SELLER));
    expect(screen.getByRole("button")).toHaveTextContent("0");

    fireEvent.click(screen.getByRole("button"));
    rerender(app(null));
    expect(screen.getByRole("button")).toHaveTextContent("0");
  });

  it("keeps what a signed-out visitor started when they sign in", () => {
    const { rerender } = render(app(null));
    fireEvent.click(screen.getByRole("button"));
    rerender(app(BUYER));
    expect(screen.getByRole("button")).toHaveTextContent("1");
  });
});

/** A page that asks for a listing's conversation and registers listing subjects, showing the state. */
function ListingChatProbe() {
  const { open, pane, composerFocusRequest, requestListingChat, setSubject, resetActiveView, addTurn } = useConversation();
  function askOnA() {
    addTurn({ kind: "question", id: newTurnId(), text: "any claims?", listingId: "listing-a", title: "listing-a", status: "pending", question: null, privateOutcome: null, problem: null });
  }
  function register(listingId: string, canAsk = true) {
    setSubject({ kind: "listing", listingId, title: listingId, canAsk });
  }
  return (
    <>
      <output data-testid="state">{`${open ? "open" : "closed"} ${pane} ${composerFocusRequest}`}</output>
      <button type="button" onClick={() => requestListingChat("listing-a")}>ask a</button>
      <button type="button" onClick={() => register("listing-a")}>show a</button>
      <button type="button" onClick={() => register("listing-a", false)}>show closed a</button>
      <button type="button" onClick={() => register("listing-b")}>show b</button>
      <button type="button" onClick={resetActiveView}>logo</button>
      <button type="button" onClick={askOnA}>question on a</button>
    </>
  );
}

function probe() {
  return (
    <NextIntlClientProvider locale="en" messages={MESSAGES.en}>
      <SessionContext.Provider value={{ user: BUYER, setUser: vi.fn() }}>
        <ConversationProvider>
          <ListingChatProbe />
        </ConversationProvider>
      </SessionContext.Provider>
    </NextIntlClientProvider>
  );
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("059C CC-2: Ask opens the asked car's conversation once, with no turn", () => {
  it("C1: opens on the asked car's page, chat first on a phone, and asks for the composer's focus", () => {
    render(probe());
    click("ask a");
    expect(screen.getByTestId("state")).toHaveTextContent("closed page 0");
    click("show a");
    expect(screen.getByTestId("state")).toHaveTextContent("open chat 1");
  });

  it("C3: is used once: the same car shown again by an ordinary visit opens nothing more", () => {
    render(probe());
    click("ask a");
    click("show a");
    click("show a");
    expect(screen.getByTestId("state")).toHaveTextContent("open chat 1");
  });

  it("C3: another car's page drops it, so it can never open that car or the next one", () => {
    render(probe());
    click("ask a");
    click("show b");
    expect(screen.getByTestId("state")).toHaveTextContent("closed page 0");
    click("show a");
    expect(screen.getByTestId("state")).toHaveTextContent("closed page 0");
  });

  it("C3: the logo's reset spends a request still on its way", () => {
    render(probe());
    click("ask a");
    click("logo");
    click("show a");
    expect(screen.getByTestId("state")).toHaveTextContent("closed page 0");
  });

  it("C3: Ask after the logo's reset opens the car's conversation", () => {
    render(probe());
    click("logo");
    click("ask a");
    click("show a");
    expect(screen.getByTestId("state")).toHaveTextContent("open chat 1");
  });

  it("C4: an old request is dropped", () => {
    vi.useFakeTimers();
    render(probe());
    click("ask a");
    vi.advanceTimersByTime(21_000);
    click("show a");
    expect(screen.getByTestId("state")).toHaveTextContent("closed page 0");
    vi.useRealTimers();
  });

  it("C4: a car that takes no question opens its conversation without focusing a composer", () => {
    render(probe());
    click("ask a");
    click("show closed a");
    expect(screen.getByTestId("state")).toHaveTextContent("open chat 0");
  });
});

describe("065I: the first question on a car page opens its conversation", () => {
  it("stays closed on an ordinary visit and opens with the first question, the car's page still in front", () => {
    render(probe());
    click("show a");
    expect(screen.getByTestId("state")).toHaveTextContent("closed page 0");
    click("question on a");
    expect(screen.getByTestId("state")).toHaveTextContent("open page 0");
  });
});
