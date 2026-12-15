import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeSearch } from "@/components/home/HomeSearch";
import type { ComparedCar, Search } from "@/lib/conversation";
import { renderInApp } from "../../../test/render";
import { ConversationProvider, useConversation, type Conversation } from "./ConversationProvider";
import { ConversationShell } from "./ConversationShell";
import { showListedResults, TURN_VIEW_PROBE, turnView, type TurnView } from "./turn-views";
import type { WorkspaceEvent } from "./workspace-events";

// 065G: a comparison sent from home is a buyer turn like a search: announced once, with its own
// turn id, before it is added, and its view recorded.

function car(listingId: string): ComparedCar {
  return { listingId, title: listingId, names: [listingId], year: 2020, mileage: 1, price: 1, ownerCount: 1, gearbox: null, fuel: null };
}

interface Heard {
  event: WorkspaceEvent;
  turnsAtSubmit: number;
}

function ViewedTwoCars({ heard }: { heard: Heard[] }) {
  const { viewCar, workspace, turns } = useConversation();
  useEffect(() => {
    viewCar(car("first"));
    viewCar(car("second"));
  }, [viewCar]);
  useEffect(() => workspace.subscribe((event) => heard.push({ event, turnsAtSubmit: document.querySelectorAll("li[data-turn]").length })), [workspace, heard]);
  return <p data-testid="turn-count">{turns.length}</p>;
}

function renderHome(heard: Heard[]) {
  return renderInApp(
    <ConversationProvider>
      <ViewedTwoCars heard={heard} />
      <ConversationShell>
        <HomeSearch>
          <p>browsing</p>
        </HomeSearch>
      </ConversationShell>
    </ConversationProvider>,
  );
}

let conversation: Conversation;
let leaveHome: () => void;

/** Home, until the test leaves it for another page while the provider stays. */
function HomeThenElsewhere() {
  const current = useConversation();
  const [home, setHome] = useState(true);
  useEffect(() => {
    conversation = current;
    leaveHome = () => setHome(false);
  });
  return home ? (
    <HomeSearch>
      <p>browsing</p>
    </HomeSearch>
  ) : (
    <p>another page</p>
  );
}

function renderLeavableHome() {
  return renderInApp(
    <ConversationProvider>
      <ConversationShell>
        <HomeThenElsewhere />
      </ConversationShell>
    </ConversationProvider>,
  );
}

const NARROWED: Search = { kind: "narrowed", filters: { make: "Toyota" }, matchingText: "Toyota" };

function bar(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>("#chat-bar input")!;
}

const recorded: TurnView[] = [];

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise<Response>(() => {}));
  document.elementFromPoint = () => null;
  Reflect.set(window, TURN_VIEW_PROBE, recorded);
});

afterEach(() => {
  Reflect.deleteProperty(window, TURN_VIEW_PROBE);
  recorded.splice(0);
  vi.unstubAllGlobals();
});

describe("065G: a comparison from home is captured like any sent turn", () => {
  it("a typed comparison is announced once, before it is added, and its view recorded", async () => {
    const heard: Heard[] = [];
    renderHome(heard);
    await userEvent.type(bar(), "compare these two{Enter}");

    const submits = heard.filter(({ event }) => event.kind === "submit");
    expect(submits).toHaveLength(1);
    expect(submits[0]).toMatchObject({ event: { kind: "submit", words: "compare these two", viewGeneration: 0 }, turnsAtSubmit: 0 });
    expect(screen.getByTestId("turn-count")).toHaveTextContent("1");
    const turnId = (submits[0].event as Extract<WorkspaceEvent, { kind: "submit" }>).turnId;
    expect(recorded.map((view) => view.turnId)).toEqual([turnId]);
    expect(turnView(turnId)).toBe(recorded[0]);
  });

  it("the comparison button is announced once with its own turn id", async () => {
    const heard: Heard[] = [];
    renderHome(heard);
    await userEvent.click(screen.getByRole("button", { name: "Compare last two cars privately" }));

    const submits = heard.filter(({ event }) => event.kind === "submit");
    expect(submits).toHaveLength(1);
    expect(submits[0]).toMatchObject({ event: { words: "Compare last two cars privately" }, turnsAtSubmit: 0 });
    expect(recorded).toHaveLength(1);
    expect(screen.getByTestId("turn-count")).toHaveTextContent("1");
  });
});

describe("065G: the context sent with a view", () => {
  it("a search narrowed by filters sends the cars its list has loaded at that instant, later pages included", async () => {
    renderLeavableHome();
    act(() => conversation.searchState![1](NARROWED));
    act(() => showListedResults(["c01", "c02"]));
    // A later page loads; the search itself does not change.
    act(() => showListedResults(["c01", "c02", "c03"]));
    await userEvent.type(bar(), "automatic{Enter}");

    expect(recorded).toHaveLength(1);
    expect(recorded[0].activeResults).toEqual(["c01", "c02", "c03"]);
  });

  it("Buy and the logo forget every view even after home has unmounted", async () => {
    renderLeavableHome();
    await userEvent.type(bar(), "family car{Enter}");
    const [{ turnId }] = recorded;
    expect(turnView(turnId)).not.toBeNull();

    act(() => leaveHome());
    expect(screen.getByText("another page")).toBeInTheDocument();
    act(() => conversation.resetActiveView());

    expect(turnView(turnId)).toBeNull();
  });
});
