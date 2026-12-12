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
