import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingOut } from "@/lib/api/types";
import { asCard, audiDisclosureBadges, endingSoonListing, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { forgetAskedListing, rememberAskedListing } from "./featured-return";
import { Masthead } from "./Masthead";

const NOW = Date.parse("2026-12-06T10:00:00Z");
// Neither car has two green badges: RV-2 no longer asks for them.
const MAZDA = asCard(liveListing(NOW)) as ListingOut;
const TOYOTA = asCard(endingSoonListing(NOW)) as ListingOut;
const TWO_CARS = [MAZDA, TOYOTA];

function shownName(): string {
  return screen.getByRole("heading", { level: 1 }).textContent ?? "";
}

function carousel(): HTMLElement {
  return screen.getByRole("region", { name: "On sale now" });
}

/** 059 RC-2: the photo box is no longer a link of its own; the car's one link spans it. */
function photoBox(): HTMLElement {
  return document.querySelector<HTMLElement>("[data-masthead-photo]")!;
}

function preferReducedMotion(reduce: boolean) {
  // jsdom has no matchMedia.
  vi.stubGlobal("matchMedia", () => ({ matches: reduce }));
}

beforeEach(() => {
  vi.useFakeTimers();
  preferReducedMotion(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the home masthead carousel (spec 046 RV-1 to RV-5)", () => {
  it("AC-1: the first ranked car's real cover, never the concept artwork, with no green badges asked for", () => {
    renderInApp(<Masthead listings={TWO_CARS} />);
    const cover = photoBox().querySelector("img")!;
    expect(cover.getAttribute("src")).toContain(MAZDA.photos[0].id);
    expect(cover).toHaveClass("object-cover", "opacity-100");
    expect(document.querySelector('img[src*="model-study"]')).toBeNull();
    expect(screen.queryByText(/Concept artwork/)).toBeNull();
  });

  it("AC-2: On sale now, the name and year, the facts, the high bid and the time left; the name links to the car", () => {
    renderInApp(<Masthead listings={TWO_CARS} />);
    const region = carousel();
    expect(region).toHaveTextContent("On sale now");
    const heading = screen.getByRole("heading", { level: 1 });
    expect(within(heading).getByText("Mazda 3 Sport")).toHaveAttribute("dir", "auto");
    expect(heading).toHaveTextContent("Mazda 3 Sport 2019");
    expect(region).toHaveTextContent("86,400 km · Automatic");
    expect(region).toHaveTextContent("High bid₪72,500");
    expect(region).toHaveTextContent("Time left2d 3h");
    expect(screen.getByRole("link", { name: "Mazda 3 Sport 2019" })).toHaveAttribute("href", `/en/listings/${MAZDA.id}`);
    expect(screen.getByRole("link", { name: "Ask the agent" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse auctions" })).toHaveAttribute("href", "#all-auctions");
  });

  it.each([
    ["en", "Seller disclosure 2 of 3", "Car: Partial vehicle history", "Car: Yellow. Notices"],
    ["he", "גילוי המוכר 2 מתוך 3", "הרכב: היסטוריית רכב חלקית", "הרכב: צהוב. הערות"],
  ] as const)("RV-3, 051e: %s rotates the two named marks with the car, including notices", (locale, seller, car, notice) => {
    const first = asCard({ ...endingSoonListing(NOW), badges: audiDisclosureBadges() });
    renderInApp(<Masthead listings={[first, MAZDA]} />, { locale });
    const marks = () => [...document.querySelectorAll("[data-badge-mark]")];
    expect(marks().map((mark) => mark.getAttribute("aria-label"))).toEqual([seller, car]);
    expect(marks()[0].querySelector("svg")).toHaveAttribute("data-shield-level", "2");
    expect(marks()[1].querySelector("svg")).toHaveAttribute("data-car-colour", "grey");
    act(() => vi.advanceTimersByTime(5000));
    expect(marks()[0].querySelector("svg")).toHaveAttribute("data-shield-level", "unknown");
    expect(marks()[1]).toHaveAccessibleName(notice);
    expect(marks()[1].querySelector("svg")).toHaveAttribute("data-car-colour", "yellow");
  });

  it.each([
    ["en", "Seller", "Vehicle", "Seller disclosure 2 of 3"],
    ["he", "שקיפות", "הרכב", "גילוי המוכר 2 מתוך 3"],
  ] as const)("RV-3, AC-2: %s captions each mark on every slide, and a screen reader hears each badge once", (locale, sellerCaption, carCaption, sellerStatus) => {
    const first = asCard({ ...endingSoonListing(NOW), badges: audiDisclosureBadges() });
    // The second car has no checks yet: its grey marks keep the same captions.
    renderInApp(<Masthead listings={[first, { ...MAZDA, badges: [] }]} />, { locale });
    const region = screen.getByRole("region");
    for (const slide of [0, 1]) {
      const captions = [...region.querySelectorAll("[data-badge-caption]")];
      expect(captions.map((caption) => caption.textContent)).toEqual([sellerCaption, carCaption]);
      for (const caption of captions) {
        expect(caption).toHaveClass("type-label", "text-ink-muted");
        expect(caption).toHaveAttribute("aria-hidden", "true");
      }
      const marks = within(region).getAllByRole("img");
      expect(marks).toHaveLength(2);
      for (const mark of marks) expect(mark).toHaveAccessibleName(mark.getAttribute("aria-label")!);
      if (slide === 0) expect(marks[0]).toHaveAccessibleName(sellerStatus);
      act(() => vi.advanceTimersByTime(5000));
    }
  });

  it("RV-3: missing checks stay neutral and never imply a disclosure level", () => {
    renderInApp(<Masthead listings={[{ ...MAZDA, badges: [] }]} />);
    const marks = within(carousel()).getAllByRole("img", { name: /Checks not ready/ });
    expect(marks.map((mark) => mark.dataset.colour)).toEqual(["grey", "grey"]);
    expect(marks[0].querySelector("svg")).toHaveAttribute("data-shield-level", "unknown");
  });

  it("AC-2: a car with no bid shows its starting price, and a car with no photo says so", () => {
    renderInApp(<Masthead listings={[TOYOTA]} />);
    expect(carousel()).toHaveTextContent("Starting price₪95,000");
    expect(screen.getByRole("link", { name: "Toyota Corolla 2021" })).toBeInTheDocument();
    expect(photoBox()).toHaveTextContent("No photo");
  });

  it("061D U3.2b: a cover failing after the car changed leaves the next cover intact; the shown car's own failure says so", () => {
    const toyotaCover = { id: "toyota-cover", url: `/api/v1/listings/${TOYOTA.id}/photos/toyota-cover` };
    renderInApp(<Masthead listings={[MAZDA, { ...TOYOTA, photos: [toyotaCover] }]} />);
    const mazdaCover = photoBox().querySelector(`img[src*="${MAZDA.photos[0].id}"]`)!;
    fireEvent.click(screen.getByRole("button", { name: "Next car" }));
    fireEvent.error(mazdaCover);
    const shown = photoBox().querySelector('img[src*="toyota-cover"]')!;
    expect(shown).toHaveClass("opacity-100");
    expect(photoBox()).not.toHaveTextContent("No photo");
    fireEvent.click(screen.getByRole("button", { name: "Previous car" }));
    expect(photoBox().querySelector(`img[src*="${MAZDA.photos[0].id}"]`)).toBeNull();
    expect(photoBox()).toHaveTextContent("No photo");
    expect(screen.getByRole("link", { name: "Mazda 3 Sport 2019" })).toBeInTheDocument();
  });

  it("AC-3: next and previous change the car; the bars show which one; one car has no controls", () => {
    const { unmount } = renderInApp(<Masthead listings={TWO_CARS} />);
    fireEvent.click(screen.getByRole("button", { name: "Next car" }));
    expect(shownName()).toBe("Toyota Corolla 2021");
    expect(screen.getByRole("link", { name: "Toyota Corolla 2021" })).toHaveAttribute("href", `/en/listings/${TOYOTA.id}`);
    expect(screen.getByRole("button", { name: "Show Toyota Corolla 2021" })).toHaveAttribute("aria-current", "true");
    fireEvent.click(screen.getByRole("button", { name: "Previous car" }));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
    fireEvent.click(screen.getByRole("button", { name: "Show Toyota Corolla 2021" }));
    expect(shownName()).toBe("Toyota Corolla 2021");
    unmount();
    renderInApp(<Masthead listings={[MAZDA]} />);
    // 059 RC-4: each badge mark is its own button now; one car still has no carousel controls.
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button.querySelectorAll("[data-badge-mark]")).toHaveLength(1);
  });

  it("AC-3: advances by itself after 5 seconds", () => {
    renderInApp(<Masthead listings={TWO_CARS} />);
    act(() => vi.advanceTimersByTime(4999));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
    act(() => vi.advanceTimersByTime(1));
    expect(shownName()).toBe("Toyota Corolla 2021");
  });

  it("AC-3: not while it is pointed at or focused", () => {
    renderInApp(<Masthead listings={TWO_CARS} />);
    fireEvent.pointerEnter(carousel());
    act(() => vi.advanceTimersByTime(20000));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
    fireEvent.pointerLeave(carousel());
    act(() => screen.getByRole("button", { name: "Next car" }).focus());
    act(() => vi.advanceTimersByTime(20000));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
  });

  it("AC-3: never under prefers-reduced-motion", () => {
    preferReducedMotion(true);
    renderInApp(<Masthead listings={TWO_CARS} />);
    act(() => vi.advanceTimersByTime(60000));
    expect(shownName()).toBe("Mazda 3 Sport 2019");
  });

  it.each([
    ["en", "Pause the rotation", "Resume the rotation"],
    ["he", "עצירת המעבר האוטומטי", "המשך המעבר האוטומטי"],
  ] as const)("061E U4.4, A1 (%s): the visitor pauses the turn and resumes it, keeping the car on show", (locale, pause, resume) => {
    renderInApp(<Masthead listings={TWO_CARS} />, { locale });
    const first = shownName();
    fireEvent.click(screen.getByRole("button", { name: pause }));
    // Focus left the carousel, so only the pause holds it.
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => vi.advanceTimersByTime(30_000));
    expect(shownName()).toBe(first);
    fireEvent.click(screen.getByRole("button", { name: resume }));
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => vi.advanceTimersByTime(5000));
    expect(shownName()).not.toBe(first);
  });

  it("061E U4.4, A1: the pause switch is a 44px target, not offered under reduced motion, and absent for one car", () => {
    const { unmount } = renderInApp(<Masthead listings={TWO_CARS} />);
    expect(screen.getByRole("button", { name: "Pause the rotation" })).toHaveClass("size-11", "motion-reduce:hidden");
    unmount();
    renderInApp(<Masthead listings={[MAZDA]} />);
    expect(screen.queryByRole("button", { name: "Pause the rotation" })).toBeNull();
  });

  it("RV-4: the cross-fade is off under reduced motion", () => {
    renderInApp(<Masthead listings={TWO_CARS} />);
    expect(photoBox().querySelector("img")).toHaveClass(
      "transition-opacity",
      "motion-reduce:transition-none",
    );
  });

  it("RV-4: in Hebrew the arrows are the mirrored ones and the copy is Hebrew", () => {
    renderInApp(<Masthead listings={TWO_CARS} />, { locale: "he" });
    expect(screen.getByRole("region", { name: "במכירה עכשיו" })).toHaveTextContent("ההצעה הגבוהה");
    for (const name of ["הרכב הקודם", "הרכב הבא"]) {
      expect(screen.getByRole("button", { name }).querySelector("svg")).toHaveClass("directional");
    }
  });

  it("RV-3: the cover keeps its top right corner, where the demo photos print their DEMO label", () => {
    renderInApp(<Masthead listings={TWO_CARS} />);
    const covers = photoBox().querySelectorAll("img");
    expect(covers).toHaveLength(1);
    expect(covers[0]).toHaveClass("object-cover", "object-right-top");
  });

  it.each([
    ["en", "Previous car", "Next car", "Show Mazda 3 Sport 2019", "Show Toyota Corolla 2021"],
    ["he", "הרכב הקודם", "הרכב הבא", "הצגת Mazda 3 Sport 2019", "הצגת Toyota Corolla 2021"],
  ] as const)("RV-4: in %s the controls are light marks inside 44px targets", (locale, previous, next, current, other) => {
    renderInApp(<Masthead listings={TWO_CARS} />, { locale });
    for (const name of [previous, next]) {
      const arrow = screen.getByRole("button", { name });
      expect(arrow).toHaveClass("size-11");
      expect(arrow.querySelector("span")).toHaveClass("size-8", "bg-ink/45");
      expect(arrow.querySelector("svg")).toHaveAttribute("width", "16");
    }
    const currentDash = screen.getByRole("button", { name: current });
    const otherDash = screen.getByRole("button", { name: other });
    expect(currentDash).toHaveClass("size-11");
    expect(currentDash.firstElementChild).toHaveClass("h-0.5", "bg-signal");
    expect(otherDash.firstElementChild).toHaveClass("h-0.5", "bg-surface-3");
    expect(currentDash.parentElement).not.toHaveClass("bg-ink");
  });

  it("AC-4, RV-2: with no car, the headline and the two actions, and no h1 of its own", () => {
    renderInApp(<Masthead listings={[]} />);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "On sale now" })).toBeNull();
    expect(screen.getByRole("link", { name: "Ask the agent" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each(["en", "he"] as const)("AC-4: with no car, %s names the masthead TurboBid and shows no car", (locale) => {
    renderInApp(<Masthead listings={[]} />, { locale });
    const heading = screen.getByRole("heading", { level: 2, name: "TurboBid" });
    expect(screen.getByRole("region", { name: "TurboBid" })).toContainElement(heading);
    const wordmark = within(heading).getByText("Bid").parentElement!;
    expect(wordmark).toHaveAttribute("lang", "en");
    expect(wordmark).toHaveAttribute("dir", "ltr");
    expect(document.body).not.toHaveTextContent(/Q3|2024/);
  });
});

// 059C: seven ranked cars in isolation; the ranked query that supplies seven is 059B's.
const SEVEN_CARS = Array.from({ length: 7 }, (_, index) => ({
  ...MAZDA,
  id: `car-${index + 1}`,
  car: { ...MAZDA.car, year: 2015 + index },
})) as ListingOut[];

function askLink(): HTMLElement {
  return screen.getByRole("link", { name: "Ask the agent" });
}

/** The test has no router: a click on a link stays on the page. */
function stayOnPage(event: Event) {
  event.preventDefault();
}

describe("059C CC-1, CC-3: Ask about the car on show", () => {
  beforeEach(() => window.addEventListener("click", stayOnPage, true));
  afterEach(() => window.removeEventListener("click", stayOnPage, true));

  it("C1: at 4.99 s on the seventh car, Ask opens that car and the rotation stops for good", () => {
    renderInApp(<Masthead listings={SEVEN_CARS} />);
    for (let car = 1; car < 7; car++) act(() => vi.advanceTimersByTime(5000));
    act(() => vi.advanceTimersByTime(4990));
    expect(shownName()).toContain("2021");
    expect(askLink()).toHaveAttribute("href", "/en/listings/car-7");
    expect(askLink()).toHaveAttribute("data-ask-listing", "car-7");

    fireEvent.click(askLink());
    act(() => vi.advanceTimersByTime(30_000));
    expect(shownName()).toContain("2021");
    expect(askLink()).toHaveAttribute("href", "/en/listings/car-7");
  });

  it("C1: a modified click (a new tab) leaves the carousel running", () => {
    renderInApp(<Masthead listings={SEVEN_CARS} />);
    fireEvent.click(askLink(), { ctrlKey: true });
    act(() => vi.advanceTimersByTime(5000));
    expect(shownName()).toContain("2016");
  });

  it("C1: Back features the asked car again with a full 5 seconds; any other visit starts at the first", () => {
    window.history.pushState({}, "", "/en");
    rememberAskedListing("car-7");
    window.dispatchEvent(new PopStateEvent("popstate"));
    const { unmount } = renderInApp(<Masthead listings={SEVEN_CARS} />);
    expect(shownName()).toContain("2021");
    act(() => vi.advanceTimersByTime(4999));
    expect(shownName()).toContain("2021");
    act(() => vi.advanceTimersByTime(1));
    expect(shownName()).toContain("2015");
    unmount();

    renderInApp(<Masthead listings={SEVEN_CARS} />);
    expect(shownName()).toContain("2015");
  });

  it("C1: the return is used once: a second Back to the page starts at the first car", () => {
    window.history.pushState({}, "", "/en");
    rememberAskedListing("car-7");
    window.dispatchEvent(new PopStateEvent("popstate"));
    const { unmount } = renderInApp(<Masthead listings={SEVEN_CARS} />);
    expect(shownName()).toContain("2021");
    unmount();
    window.dispatchEvent(new PopStateEvent("popstate"));
    renderInApp(<Masthead listings={SEVEN_CARS} />);
    expect(shownName()).toContain("2015");
  });

  it("C1: after the logo's reset, a later Back no longer revives the old Ask", () => {
    window.history.pushState({}, "", "/en");
    rememberAskedListing("car-4");
    forgetAskedListing();
    window.dispatchEvent(new PopStateEvent("popstate"));
    renderInApp(<Masthead listings={SEVEN_CARS} />);
    expect(shownName()).toContain("2015");
  });

  it("C1: Back to another home page than the one asked on starts at the first car", () => {
    window.history.pushState({}, "", "/en");
    rememberAskedListing("car-4");
    window.history.pushState({}, "", "/en?sort=ending");
    window.dispatchEvent(new PopStateEvent("popstate"));
    renderInApp(<Masthead listings={SEVEN_CARS} />);
    expect(shownName()).toContain("2015");
    window.history.pushState({}, "", "/en");
  });

  it("C1: Back after the asked car left the top seven starts at the first car", () => {
    window.history.pushState({}, "", "/en");
    rememberAskedListing("car-7");
    window.dispatchEvent(new PopStateEvent("popstate"));
    renderInApp(<Masthead listings={SEVEN_CARS.slice(0, 6)} />);
    expect(shownName()).toContain("2015");
  });
});
