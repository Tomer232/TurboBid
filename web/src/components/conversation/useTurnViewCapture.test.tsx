import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeSearch } from "@/components/home/HomeSearch";
import type { ComparedCar } from "@/lib/conversation";
import { renderInApp } from "../../../test/render";
import { ConversationProvider, useConversation } from "./ConversationProvider";
import { ConversationShell } from "./ConversationShell";
import { TURN_VIEW_EVENT, turnView, type TurnView } from "./turn-views";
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

function bar(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>("#chat-bar input")!;
}

const recorded: TurnView[] = [];
const keep = (event: Event) => recorded.push((event as CustomEvent<TurnView>).detail);

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise<Response>(() => {}));
  document.elementFromPoint = () => null;
  window.addEventListener(TURN_VIEW_EVENT, keep);
});

afterEach(() => {
  window.removeEventListener(TURN_VIEW_EVENT, keep);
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
