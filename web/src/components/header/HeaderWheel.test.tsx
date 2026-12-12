import { fireEvent, screen } from "@testing-library/react";
import { ReadonlyURLSearchParams, useSearchParams } from "next/navigation";
import { useReducer } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Link } from "@/i18n/navigation";
import { renderInApp } from "../../../test/render";
import { HeaderWheel } from "./HeaderWheel";

function WheelWithLinks() {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  return (
    <>
      <button onClick={rerender}>Re-render</button>
      <Link href="/">
        <HeaderWheel />
        TurboBid
      </Link>
      <Link href="/sell">Sell a car</Link>
    </>
  );
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

function renderWheelWithLinks() {
  const result = renderInApp(<WheelWithLinks />);
  const wheel = result.container.querySelector("svg")!;
  const spokes = wheel.querySelector("[class*=wheel-spin]")!;
  return { ...result, wheel, spokes };
}

// jsdom has no AnimationEvent, so React listens for the webkit-prefixed event names there.
function finishTurn(spokes: Element) {
  fireEvent(spokes, new Event("webkitAnimationIteration", { bubbles: true }));
}

function finishSettling(spokes: Element) {
  fireEvent(spokes, new Event("webkitAnimationEnd", { bubbles: true }));
}

describe("header wheel (SH-1)", () => {
  it("is decoration: the home link is still named TurboBid", () => {
    const { wheel } = renderWheelWithLinks();
    expect(wheel).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("link", { name: "TurboBid" })).toBeInTheDocument();
  });

  it("turns on first paint, then finishes its turn and settles once the page has loaded", () => {
    const { wheel, spokes } = renderWheelWithLinks();
    expect(wheel).toHaveAttribute("data-motion", "spinning");
    finishTurn(spokes);
    expect(wheel).toHaveAttribute("data-motion", "settling");
    finishSettling(spokes);
    expect(wheel).toHaveAttribute("data-motion", "still");
  });

  it("turns while a link's page is on its way and stops after the route changes", () => {
    const { wheel, spokes } = renderWheelWithLinks();
    finishTurn(spokes);
    finishSettling(spokes);

    fireEvent.click(screen.getByRole("link", { name: "Sell a car" }));
    expect(wheel).toHaveAttribute("data-motion", "spinning");
    finishTurn(spokes);
    expect(wheel).toHaveAttribute("data-motion", "spinning");

    vi.mocked(useSearchParams).mockReturnValue(new URLSearchParams("page=2") as ReadonlyURLSearchParams);
    fireEvent.click(screen.getByRole("button", { name: "Re-render" }));
    finishTurn(spokes);
    expect(wheel).toHaveAttribute("data-motion", "settling");
  });

  it("stays still for a link to the page already open, or one opened in a new tab", () => {
    const { wheel, spokes } = renderWheelWithLinks();
    finishTurn(spokes);
    finishSettling(spokes);

    fireEvent.click(screen.getByRole("link", { name: "Sell a car" }), { ctrlKey: true });
    window.history.replaceState(null, "", "/en/sell");
    fireEvent.click(screen.getByRole("link", { name: "Sell a car" }));
    expect(wheel).toHaveAttribute("data-motion", "still");
  });

  it("stops turning if a navigation never arrives", () => {
    vi.useFakeTimers();
    const { wheel, spokes } = renderWheelWithLinks();
    finishTurn(spokes);
    finishSettling(spokes);

    fireEvent.click(screen.getByRole("link", { name: "Sell a car" }));
    vi.advanceTimersByTime(10_000);
    finishTurn(spokes);
    expect(wheel).toHaveAttribute("data-motion", "settling");
    vi.useRealTimers();
  });
});
