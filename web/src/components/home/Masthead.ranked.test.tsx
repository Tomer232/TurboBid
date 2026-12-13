import { act, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingOut } from "@/lib/api/types";
import { asCard, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { Masthead } from "./Masthead";

const { requestListingChat, rememberAskedListing } = vi.hoisted(() => ({
  requestListingChat: vi.fn(),
  rememberAskedListing: vi.fn(),
}));

vi.mock("@/components/conversation/ConversationProvider", () => ({
  useConversation: () => ({ requestListingChat }),
}));

vi.mock("./featured-return", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./featured-return")>()),
  rememberAskedListing,
}));

// Spec 059B, RC-1 to RC-3: seven ranked cars, one link over the whole feature, narrow controls.
// The badge tips (RC-4) are in MastheadBadges.test.tsx.

const NOW = Date.parse("2026-12-06T10:00:00Z");
const MAZDA = asCard(liveListing(NOW)) as ListingOut;

/** `count` ranked cars, told apart by model year: 2001, 2002, and so on. */
function rankedCars(count: number): ListingOut[] {
  return Array.from({ length: count }, (_, index) => ({
    ...MAZDA,
    id: `0b5e7a10-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    car: { ...MAZDA.car, year: 2001 + index } as ListingOut["car"],
  }));
}

function carName(year: number): string {
  return `Mazda 3 Sport ${year}`;
}

function shownName(): string {
  return screen.getByRole("heading", { level: 1 }).textContent ?? "";
}

function carLink(): HTMLElement {
  return within(screen.getByRole("heading", { level: 1 })).getByRole("link");
}

function askLink(): HTMLElement {
  return screen.getByRole("link", { name: "Ask the agent" });
}

/** The test has no router: a click on a link stays on the page. */
function stayOnPage(event: Event) {
  event.preventDefault();
}

function indicators(): HTMLElement[] {
  return screen.queryAllByRole("button", { name: /^Show / });
}

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

let refresh: (listings: ListingOut[]) => void = () => {};

/** The masthead with the page's server props swapped, as a sign-in refresh does. */
function Refreshing({ first }: { first: ListingOut[] }) {
  const [listings, setListings] = useState(first);
  useEffect(() => {
    refresh = setListings;
  }, []);
  return <Masthead listings={listings} />;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("059B RC-1: up to seven ranked live cars", () => {
  it.each([0, 1, 3, 5, 7, 9])("B1: with %i candidates it shows them in rank order, then wraps", (count) => {
    renderInApp(<Masthead listings={rankedCars(count)} />);
    const shown = Math.min(count, 7);
    if (shown === 0) {
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
      expect(screen.getByRole("heading", { level: 2, name: "TurboBid" })).toBeInTheDocument();
      return;
    }
    expect(indicators()).toHaveLength(shown > 1 ? shown : 0);
    for (let step = 0; step <= shown; step += 1) {
      expect(shownName()).toBe(carName(2001 + (step % shown)));
      advance(5000);
    }
  });

  it("B1: tied cars keep the server's order; the masthead never re-sorts", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Masthead listings={[third, first, second]} />);
    expect(indicators().map((button) => button.getAttribute("aria-label"))).toEqual(
      [2003, 2001, 2002].map((year) => `Show ${carName(year)}`),
    );
  });

  it("B1: an expired leader whose close is still pending is never shown", () => {
    const [leader, ...rest] = rankedCars(3);
    renderInApp(<Masthead listings={[{ ...leader, ends_at: new Date(NOW).toISOString() }, ...rest]} />);
    expect(shownName()).toBe(carName(2002));
    expect(indicators()).toHaveLength(2);
  });

  it("B1: a car leaves the rotation the moment its auction ends", () => {
    const [leader, ...rest] = rankedCars(3);
    renderInApp(<Masthead listings={[{ ...leader, ends_at: new Date(NOW + 3000).toISOString() }, ...rest]} />);
    fireEvent.pointerEnter(screen.getByRole("region"));
    expect(shownName()).toBe(carName(2001));
    advance(3000);
    expect(shownName()).toBe(carName(2002));
    expect(indicators()).toHaveLength(2);
  });

  it("B1: every car that ends while the page stays open leaves, not only the first", () => {
    const [first, second, third] = rankedCars(3);
    const endsIn = (ms: number) => new Date(NOW + ms).toISOString();
    renderInApp(<Masthead listings={[{ ...first, ends_at: endsIn(10000) }, { ...second, ends_at: endsIn(20000) }, third]} />);
    fireEvent.pointerEnter(screen.getByRole("region"));
    advance(10000);
    expect(shownName()).toBe(carName(2002));
    advance(10000);
    expect(shownName()).toBe(carName(2003));
    expect(indicators()).toHaveLength(0);
  });

  it("B1: a held carousel tracks where the shown car moves, so a later removal takes its next car", () => {
    const cars = rankedCars(5);
    const [a, b, c, d, e] = cars;
    renderInApp(<Refreshing first={cars} />);
    fireEvent.pointerEnter(screen.getByRole("region"));
    fireEvent.click(screen.getByRole("button", { name: `Show ${carName(2003)}` }));
    act(() => refresh([b, c, d, e]));
    expect(shownName()).toBe(carName(2003));
    act(() => refresh([b, d, e]));
    expect(shownName()).toBe(carName(2004));
    act(() => refresh([a, b, d, e]));
    expect(shownName()).toBe(carName(2004));
  });

  it("B1: previous from the first car wraps to the seventh", () => {
    renderInApp(<Masthead listings={rankedCars(9)} />);
    fireEvent.click(screen.getByRole("button", { name: "Previous car" }));
    expect(shownName()).toBe(carName(2007));
    fireEvent.click(screen.getByRole("button", { name: "Next car" }));
    expect(shownName()).toBe(carName(2001));
  });

  it("B1: a refresh keeps the shown car by its ID, clamps a deleted one and drops repeats", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Refreshing first={[first, second, third]} />);
    fireEvent.click(screen.getByRole("button", { name: `Show ${carName(2002)}` }));
    act(() => refresh([third, first, second]));
    expect(shownName()).toBe(carName(2002));
    expect(screen.getByRole("button", { name: `Show ${carName(2002)}` })).toHaveAttribute("aria-current", "true");
    // The shown car is deleted: the car now in its place shows.
    act(() => refresh([third, first]));
    expect(shownName()).toBe(carName(2001));
    act(() => refresh([third, third]));
    expect(shownName()).toBe(carName(2003));
    expect(indicators()).toHaveLength(0);
  });

  it("B1: held while a badge tip is open, then moves on again", () => {
    renderInApp(<Masthead listings={rankedCars(3)} />);
    const seller = document.querySelector<HTMLElement>('[data-badge-mark="seller"]')!;
    fireEvent.pointerDown(seller, { pointerType: "touch" });
    fireEvent.click(seller);
    advance(20000);
    expect(shownName()).toBe(carName(2001));
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    advance(5000);
    expect(shownName()).toBe(carName(2002));
  });

  it("B1: a tip open when its car ends closes with it and leaves no hold behind", () => {
    const [leader, ...rest] = rankedCars(4);
    renderInApp(<Masthead listings={[{ ...leader, ends_at: new Date(NOW + 3000).toISOString() }, ...rest]} />);
    const seller = document.querySelector<HTMLElement>('[data-badge-mark="seller"]')!;
    fireEvent.pointerDown(seller, { pointerType: "touch" });
    fireEvent.click(seller);
    expect(screen.getByRole("tooltip")).toBeVisible();
    advance(3000);
    expect(shownName()).toBe(carName(2002));
    expect(seller.isConnected).toBe(false);
    expect(screen.queryByRole("tooltip")).toBeNull();
    advance(5000);
    expect(shownName()).toBe(carName(2003));
  });
});

describe("059B RC-3: focus holds the carousel only while it is inside", () => {
  it("a focused Ask that leaves with its car releases the hold, though no blur arrives", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Masthead listings={[{ ...first, ends_at: new Date(NOW + 3000).toISOString() }, second, third]} />);
    act(() => askLink().focus());
    advance(3000);
    expect(shownName()).toBe(carName(2002));
    expect(document.activeElement).toBe(document.body);
    advance(5000);
    expect(shownName()).toBe(carName(2003));
  });

  it("a focused bar removed by a refresh releases the hold while the shown car stays", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Refreshing first={[first, second, third]} />);
    act(() => screen.getByRole("button", { name: `Show ${carName(2003)}` }).focus());
    act(() => refresh([first, second]));
    expect(shownName()).toBe(carName(2001));
    expect(document.activeElement).toBe(document.body);
    advance(5000);
    expect(shownName()).toBe(carName(2002));
  });

  it("focus that survives a refresh keeps holding", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Refreshing first={[first, second, third]} />);
    const ask = askLink();
    act(() => ask.focus());
    act(() => refresh([first, second]));
    expect(ask).toHaveFocus();
    advance(20000);
    expect(shownName()).toBe(carName(2001));
  });
});

describe("059B RC-2: one link over the whole feature", () => {
  it("B2: the name is the car's only link, stretched over the masthead; every control is separate", () => {
    renderInApp(<Masthead listings={rankedCars(3)} />);
    const region = screen.getByRole("region");
    expect(within(region).getAllByRole("link").map((link) => link.textContent)).toEqual([
      carName(2001),
      "Ask the agent",
      "Browse auctions",
    ]);
    const link = carLink();
    expect(link).toHaveAccessibleName(carName(2001));
    expect(link).toHaveAttribute("href", `/en/listings/${rankedCars(1)[0].id}`);
    expect(link).toHaveClass("after:absolute", "after:inset-0", "after:z-1");
    expect(region).toHaveClass("relative");
    expect(link.querySelector("a, button")).toBeNull();
    for (const button of within(region).getAllByRole("button")) expect(button.closest("a")).toBeNull();
    // The photo box and the figures lie above the link but let a click through to it.
    for (const layer of [document.querySelector("[data-masthead-photo]"), region.querySelector(".\\@container")]) {
      expect(layer).toHaveClass("pointer-events-none", "z-2");
    }
    for (const action of within(region).getAllByRole("link").slice(1)) expect(action).toHaveClass("relative", "z-2");
  });

  it("B2: the link always opens the car on show, after a click or a turn", () => {
    const cars = rankedCars(3);
    renderInApp(<Masthead listings={cars} />);
    fireEvent.click(screen.getByRole("button", { name: "Next car" }));
    expect(carLink()).toHaveAttribute("href", `/en/listings/${cars[1].id}`);
    advance(5000);
    expect(carLink()).toHaveAttribute("href", `/en/listings/${cars[2].id}`);
    expect(carLink()).toHaveAttribute("data-listing", cars[2].id);
  });

  it("B2: a plain click keeps that car through the navigation; a new-tab click does not", () => {
    renderInApp(<Masthead listings={rankedCars(3)} />);
    fireEvent.click(carLink(), { ctrlKey: true });
    advance(5000);
    expect(shownName()).toBe(carName(2002));
    fireEvent.click(carLink());
    advance(20000);
    expect(shownName()).toBe(carName(2002));
  });

  it("B2: a press on one car's link never completes on the next car after a refresh or an expiry", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Refreshing first={[{ ...first, ends_at: new Date(NOW + 3000).toISOString() }, second, third]} />);
    const pressed = carLink();
    fireEvent.pointerDown(pressed);
    advance(3000);
    // The car under the press ended: its link left the page, so the release has nothing to open.
    expect(pressed.isConnected).toBe(false);
    expect(carLink()).not.toBe(pressed);
    expect(carLink()).toHaveAttribute("href", `/en/listings/${second.id}`);
    const next = carLink();
    fireEvent.pointerDown(next);
    act(() => refresh([third, second]));
    expect(carLink()).toBe(next);
    act(() => refresh([third]));
    expect(next.isConnected).toBe(false);
    expect(carLink()).toHaveAttribute("href", `/en/listings/${third.id}`);
  });
});

describe("059B RC-2, 059C CC-1: a press on Ask never moves to another car", () => {
  beforeEach(() => window.addEventListener("click", stayOnPage, true));
  afterEach(() => window.removeEventListener("click", stayOnPage, true));

  /** The release of a press begun before the car changed: the click lands where the press began. */
  function release(pressed: HTMLElement) {
    fireEvent.pointerUp(pressed);
    fireEvent.click(pressed);
  }

  it("J2: a press on Ask when its car ends asks about no car, not the next one", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Masthead listings={[{ ...first, ends_at: new Date(NOW + 3000).toISOString() }, second, third]} />);
    fireEvent.pointerEnter(screen.getByRole("region"));
    const pressed = askLink();
    fireEvent.pointerDown(pressed);
    advance(3000);
    expect(shownName()).toBe(carName(2002));
    expect(pressed.isConnected).toBe(false);
    expect(askLink()).toHaveAttribute("data-ask-listing", second.id);
    release(pressed);
    expect(requestListingChat).not.toHaveBeenCalled();
    expect(rememberAskedListing).not.toHaveBeenCalled();
  });

  it("J2: a press on Ask when a refresh removes its car asks about no car", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Refreshing first={[first, second, third]} />);
    fireEvent.pointerEnter(screen.getByRole("region"));
    const pressed = askLink();
    fireEvent.pointerDown(pressed);
    act(() => refresh([second, third]));
    expect(shownName()).toBe(carName(2002));
    expect(pressed.isConnected).toBe(false);
    release(pressed);
    expect(requestListingChat).not.toHaveBeenCalled();
    expect(rememberAskedListing).not.toHaveBeenCalled();
    // The new Ask asks about the car now on show.
    fireEvent.click(askLink());
    expect(requestListingChat).toHaveBeenCalledExactlyOnceWith(second.id);
    expect(rememberAskedListing).toHaveBeenCalledExactlyOnceWith(second.id);
  });

  it("J2: when the shown car only moves in rank, Ask stays the same control, keeps focus and asks about it", () => {
    const [first, second, third] = rankedCars(3);
    renderInApp(<Refreshing first={[first, second, third]} />);
    fireEvent.click(screen.getByRole("button", { name: `Show ${carName(2002)}` }));
    const focused = askLink();
    act(() => focused.focus());
    fireEvent.pointerDown(focused);
    act(() => refresh([third, first, second]));
    expect(askLink()).toBe(focused);
    expect(focused).toHaveFocus();
    release(focused);
    expect(requestListingChat).toHaveBeenCalledExactlyOnceWith(second.id);
    expect(rememberAskedListing).toHaveBeenCalledExactlyOnceWith(second.id);
  });
});

describe("059B RC-3: controls that fit a narrow column", () => {
  it.each([
    ["en", "Car 3 of 7"],
    ["he", "רכב 3 מתוך 7"],
  ] as const)("B4: %s shows the position as 3 / 7 for a narrow column and every bar for a wide one", (locale, spoken) => {
    renderInApp(<Masthead listings={rankedCars(7)} />, { locale });
    advance(5000);
    advance(5000);
    const position = document.querySelector<HTMLElement>("[data-car-position]")!;
    expect(position).toHaveClass("@min-[480px]/photo:hidden");
    expect(position.querySelector('[aria-hidden="true"]')).toHaveTextContent("3 / 7");
    expect(position).toHaveTextContent(spoken);
    const bars = screen.getAllByRole("button", { name: /^(Show|הצגת) / });
    expect(bars).toHaveLength(7);
    expect(bars[0].parentElement).toHaveClass("hidden", "@min-[480px]/photo:flex");
    const badges = [...document.querySelectorAll("[data-badge-mark]")].map((mark) => mark.closest("button"));
    expect(new Set(badges).size).toBe(2);
    for (const control of screen.getAllByRole("button")) {
      if (badges.some((badge) => badge === control)) expect(control).toHaveClass("min-h-11", "min-w-11");
      else expect(control).toHaveClass("size-11");
    }
    expect(document.querySelector("[data-masthead-photo]")).toHaveClass("@container/photo");
  });
});
