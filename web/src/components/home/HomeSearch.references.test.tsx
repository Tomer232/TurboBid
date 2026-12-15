import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { registerVisibleCar } from "@/components/card/visible-cars";
import { useCarTurnFollower, useCarTurnHandler, type CarTurn, type EndReason } from "@/components/conversation/car-references";
import { ConversationProvider, useConversation } from "@/components/conversation/ConversationProvider";
import type { WorkspaceEvent } from "@/components/conversation/workspace-events";
import type { ComparedCar } from "@/lib/conversation";
import type { CarIntent } from "@/lib/references/route-turn";
import { findAnswer } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { HomeSearch } from "./HomeSearch";

// 065H: a home turn about a car on screen goes, once, to whoever answers or bids, with the cars
// it means; nothing about the car is sent while the buyer still has to choose.

const NOW = Date.parse("2026-12-15T10:00:00Z");
const FIND_PATH = "/api/listing/listings/find";
const FACTS_PATH = "/api/listing/listings/visible-facts";
const TOYOTA = "00000000-0000-4000-8000-000000000001";
const MITSUBISHI = "00000000-0000-4000-8000-000000000002";
const MAZDA = "00000000-0000-4000-8000-000000000003";

let fetch: MockInstance<typeof globalThis.fetch>;
const removals: (() => void)[] = [];
/** The photo colour each listing's last review found in conflict with its registry colour. */
let conflictingPhotoColours: Record<string, string> = {};

/** A card on screen as 065G registers it; jsdom lays nothing out, so each says where it is. */
function showCard(listingId: string, name: string, colour: string, left: number, coverUrl: string | null = null) {
  const card = document.createElement("article");
  card.innerHTML = "<div data-car-photo></div><h3 data-car-identity></h3>";
  card.dataset.listing = listingId;
  document.body.append(card);
  for (const element of [card, ...card.children] as HTMLElement[]) {
    element.getBoundingClientRect = () => ({ top: 0, left, width: 200, height: 200, right: left + 200, bottom: 200 }) as DOMRect;
  }
  removals.push(registerVisibleCar(listingId, {
    root: { current: card },
    section: "row",
    facts: { listingId, name, year: 2019, colour, price: 80_000, coverUrl },
    slide: null,
  }));
}

function Taker({ intents, taken }: { intents: CarIntent[]; taken: CarTurn[] }) {
  useCarTurnHandler(intents, (turn) => taken.push(turn));
  return null;
}

function AmountTaker({ took, ended }: { took: string[]; ended: EndReason[] }) {
  useCarTurnFollower({
    takeTypedReply: (words) => /^[\d,]+$/u.test(words) && took.push(words) > 0,
    end: (reason) => ended.push(reason),
  });
  return null;
}

function Listener({ heard }: { heard: WorkspaceEvent[] }) {
  const { workspace } = useConversation();
  useEffect(() => workspace.subscribe((event) => heard.push(event)), [workspace, heard]);
  return null;
}

/** Two cars the buyer opened earlier, as their pages record them. */
function OpenedEarlier() {
  const { viewCar, turns } = useConversation();
  useEffect(() => {
    for (const [listingId, title] of [[TOYOTA, "TOYOTA COROLLA 2019"], [MITSUBISHI, "MITSUBISHI SPACE STAR 2020"]]) {
      const car: ComparedCar = { listingId, title, names: [], year: 2019, mileage: null, price: 80_000, ownerCount: null, gearbox: null, fuel: null };
      viewCar(car);
    }
  }, [viewCar]);
  const compared = turns.flatMap((turn) => (turn.kind === "comparison" ? (turn.cars ?? []).map((car) => car.listingId) : []));
  return <output data-testid="compared">{compared.join(" ")}</output>;
}

function renderHome(taken: CarTurn[] | null, heard: WorkspaceEvent[] = [], follower?: { took: string[]; ended: EndReason[] }, opened = false) {
  return renderInApp(
    <ConversationProvider>
      {opened && <OpenedEarlier />}
      <Listener heard={heard} />
      {follower && <AmountTaker {...follower} />}
      {taken && <Taker intents={["ask", "compare", "bid"]} taken={taken} />}
      <HomeSearch>
        <p>browsing</p>
      </HomeSearch>
    </ConversationProvider>,
    { locale: "he" },
  );
}

function bar(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>("#chat-bar input")!;
}

function findCalls(): number {
  return fetch.mock.calls.filter(([url]) => String(url).endsWith(FIND_PATH)).length;
}

/** The ids each visible-facts request asked for. */
function factsRequests(): string[][] {
  return fetch.mock.calls
    .filter(([url]) => String(url).endsWith(FACTS_PATH))
    .map(([, init]) => JSON.parse(String(init?.body)).listing_ids);
}

/** The listing service's public facts: every asked-for car is live, with its photo conflict if any. */
function visibleFactsAnswer(init?: RequestInit): Response {
  const ids: string[] = JSON.parse(String(init?.body)).listing_ids;
  return jsonResponse(200, {
    listings: ids.map((id) => ({
      id, names: [], year: 2019, colour_he: null, price: 80_000, conflicting_photo_colour: conflictingPhotoColours[id] ?? null,
    })),
  });
}

beforeEach(() => {
  conflictingPhotoColours = {};
  fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) =>
    String(url).endsWith(FACTS_PATH) ? visibleFactsAnswer(init) : jsonResponse(200, findAnswer(NOW, "he")));
  // Each point lands on the card under it, by its place on the row.
  document.elementFromPoint = (x: number) =>
    [...document.querySelectorAll<HTMLElement>("article[data-listing]")].find((card) => {
      const { left, width } = card.getBoundingClientRect();
      return x >= left && x < left + width;
    }) ?? null;
  showCard(TOYOTA, "TOYOTA COROLLA 2019", "כחול כהה מטל", 600);
  showCard(MITSUBISHI, "MITSUBISHI SPACE STAR 2020", "לבן", 300);
});

afterEach(() => {
  removals.splice(0).forEach((remove) => remove());
  document.querySelectorAll("article[data-listing]").forEach((card) => card.remove());
});

describe("065H: home turns about shown cars", () => {
  it.each([
    { words: ["רכב המשפחה הזול ביותר"] },
    { words: ["רכב ספורט", "ועכשיו הכי זול"] },
    { words: ["sports car", "and now the cheapest"] },
  ])("065I DJ-7: sends $words to Find with a car handler mounted", async ({ words }) => {
    const taken: CarTurn[] = [];
    renderHome(taken);
    for (const text of words) {
      fireEvent.change(bar(), { target: { value: text } });
      await act(async () => fireEvent.submit(bar().closest("form")!));
    }
    const searches = fetch.mock.calls.filter(([url]) => String(url).endsWith(FIND_PATH));
    expect(searches.map(([, init]) => JSON.parse(String(init?.body)).text)).toEqual(
      words.map((_, index) => words.slice(0, index + 1).join("\n")),
    );
    expect(taken).toEqual([]);
  });

  it("hands the blue car's question on once, under the turn's own id, and never searches", async () => {
    const taken: CarTurn[] = [];
    const heard: WorkspaceEvent[] = [];
    renderHome(taken, heard);
    await userEvent.type(bar(), "לרכב הכחול יש אורות אוטומטיים?{Enter}{Enter}");

    expect(taken).toHaveLength(1);
    expect(taken[0]).toMatchObject({ route: "ask", listingIds: [TOYOTA], words: "לרכב הכחול יש אורות אוטומטיים?" });
    const submits = heard.filter((event) => event.kind === "submit");
    expect(submits).toEqual([expect.objectContaining({ turnId: taken[0].turnId })]);
    expect(findCalls()).toBe(0);
    expect(bar()).toHaveValue("");
  });

  it("follows the named Mitsubishi and bids on it", async () => {
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "כמה מושבים יש למיצובישי?{Enter}");
    await userEvent.type(bar(), "תציע עליו{Enter}");

    expect(taken.map(({ route, listingIds }) => ({ route, listingIds }))).toEqual([
      { route: "ask", listingIds: [MITSUBISHI] },
      { route: "bid", listingIds: [MITSUBISHI] },
    ]);
  });

  it("offers the two blue cars, sends nothing until one is chosen, then keeps the bid", async () => {
    showCard(MAZDA, "MAZDA 3 2020", "כחול", 0);
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "תציע על הכחול{Enter}");

    expect(taken).toEqual([]);
    expect(findCalls()).toBe(0);
    const choices = screen.getByRole("list", { name: "רכבים מתאימים" });
    expect(choices).toHaveTextContent("TOYOTA COROLLA 2019");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /MAZDA 3 2020/ })));

    expect(taken).toEqual([expect.objectContaining({ route: "bid", listingIds: [MAZDA], words: "תציע על הכחול" })]);
    expect(screen.queryByRole("list", { name: "רכבים מתאימים" })).toBeNull();
  });

  it("asks which car is meant when an unopened card's photos show the colour its registry does not", async () => {
    showCard(MAZDA, "MAZDA 3 2020", "אדום", 0, "/api/v1/listings/mazda/photos/cover");
    conflictingPhotoColours = { [MAZDA]: "כחול" };
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "לרכב הכחול יש אורות אוטומטיים?{Enter}");

    const choices = await screen.findByRole("list", { name: "רכבים מתאימים" });
    expect(factsRequests()).toEqual([[TOYOTA, MITSUBISHI, MAZDA]]);
    expect(taken).toEqual([]);
    expect(findCalls()).toBe(0);
    expect(choices).toHaveTextContent("MAZDA 3 2020");
    const mazda = screen.getByRole("button", { name: /MAZDA 3 2020/ });
    expect(mazda.querySelector("img")).toHaveAttribute("src", "/api/listing/listings/mazda/photos/cover");
    expect(screen.getByRole("button", { name: /TOYOTA COROLLA 2019/ }).querySelector("img")).toBeNull();
  });

  it("asks the listing service nothing when the words name no colour", async () => {
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "כמה מושבים יש למיצובישי?{Enter}");

    expect(taken).toEqual([expect.objectContaining({ route: "ask", listingIds: [MITSUBISHI] })]);
    expect(factsRequests()).toEqual([]);
  });

  it("answers from the cards' own colours when the listing service fails", async () => {
    fetch.mockImplementation(async (url) =>
      String(url).endsWith(FACTS_PATH) ? jsonResponse(503, { code: "unavailable" }) : jsonResponse(200, findAnswer(NOW, "he")));
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "לרכב הכחול יש אורות אוטומטיים?{Enter}");

    await waitFor(() => expect(taken).toEqual([expect.objectContaining({ route: "ask", listingIds: [TOYOTA] })]));
    expect(factsRequests()).toHaveLength(1);
    expect(findCalls()).toBe(0);
  });

  it("searches for the car a statement describes, even with a car in focus and its \"it\"", async () => {
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "כמה מושבים יש למיצובישי?{Enter}");
    await userEvent.type(bar(), "אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו{Enter}");
    await userEvent.type(bar(), "תמצא לי רכב קטן שמתאים לחניה בתל אביב עבור סטודנט{Enter}");

    await waitFor(() => expect(findCalls()).toBe(2));
    expect(taken.map(({ route, listingIds }) => ({ route, listingIds }))).toEqual([{ route: "ask", listingIds: [MITSUBISHI] }]);
    const sent = fetch.mock.calls.filter(([url]) => String(url).endsWith(FIND_PATH)).map(([, init]) => JSON.parse(String(init?.body)).text);
    expect(sent[0]).toBe("אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו");
  });

  it("with no car on screen, compares the last two cars opened instead of offering an empty choice", async () => {
    removals.splice(0).forEach((remove) => remove());
    const taken: CarTurn[] = [];
    renderHome(taken, [], undefined, true);
    await userEvent.type(bar(), "תשווה בין שני הרכבים{Enter}");

    expect(screen.queryByRole("list", { name: "רכבים מתאימים" })).toBeNull();
    await waitFor(() => expect(screen.getByTestId("compared")).toHaveTextContent(`${TOYOTA} ${MITSUBISHI}`));
    expect(taken).toEqual([]);
    expect(findCalls()).toBe(0);
    expect(bar()).toHaveValue("");
  });

  it("tells the buyer no car fits a description only partly met, and sends nothing", async () => {
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "לטויוטה הלבנה יש וו גרירה?{Enter}");

    expect(await screen.findByText(/אף רכב|לא מתאים|No car/u)).toBeInTheDocument();
    expect(taken).toEqual([]);
    expect(findCalls()).toBe(0);
  });

  it("a search for a blue car still goes to Find, once", async () => {
    const taken: CarTurn[] = [];
    const heard: WorkspaceEvent[] = [];
    renderHome(taken, heard);
    await userEvent.type(bar(), "תמצא לי רכב כחול{Enter}");

    expect(taken).toEqual([]);
    expect(findCalls()).toBe(1);
    expect(heard.filter((event) => event.kind === "submit")).toHaveLength(1);
  });

  it("with no one to answer yet, a question goes to Find as before, once", async () => {
    const heard: WorkspaceEvent[] = [];
    renderHome(null, heard);
    await userEvent.type(bar(), "תציע על הכחול{Enter}");

    expect(screen.queryByRole("list", { name: "רכבים מתאימים" })).toBeNull();
    expect(findCalls()).toBe(1);
    expect(heard.filter((event) => event.kind === "submit")).toHaveLength(1);
  });

  it("after a new search, the car asked about before is not what \"it\" means", async () => {
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "כמה מושבים יש למיצובישי?{Enter}");
    await userEvent.type(bar(), "תמצא לי רכב משפחתי{Enter}");
    await act(async () => {});
    await userEvent.type(bar(), "תציע עליו{Enter}");

    expect(taken.map(({ route }) => route)).toEqual(["ask"]);
    expect(screen.getByRole("list", { name: "רכבים מתאימים" })).toBeInTheDocument();
  });

  it("keeps the amount of a bid through the choice of car", async () => {
    showCard(MAZDA, "MAZDA 3 2020", "כחול", 0);
    const taken: CarTurn[] = [];
    renderHome(taken);
    await userEvent.type(bar(), "תציע 88000 על הכחול{Enter}");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /TOYOTA COROLLA 2019/ })));

    expect(taken).toEqual([expect.objectContaining({ route: "bid", listingIds: [TOYOTA], words: "תציע 88000 על הכחול" })]);
  });

  it("gives an amount asked for to its taker, unrouted, and tells it when a search or a closed choice ends things", async () => {
    showCard(MAZDA, "MAZDA 3 2020", "כחול", 0);
    const taken: CarTurn[] = [];
    const follower = { took: [] as string[], ended: [] as EndReason[] };
    renderHome(taken, [], follower);
    await userEvent.type(bar(), "88,000{Enter}");
    expect(follower.took).toEqual(["88,000"]);
    expect(taken).toEqual([]);
    expect(findCalls()).toBe(0);

    await userEvent.type(bar(), "תציע על הכחול{Enter}");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "סגירה" })));
    await userEvent.type(bar(), "תמצא לי רכב משפחתי{Enter}");
    expect(follower.ended).toEqual(["close", "search"]);
  });
});
