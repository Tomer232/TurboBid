import { act, screen } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderInApp } from "../../../test/render";
import { CardOpening, OPENING_QUIET_MS } from "./CardOpening";

/** The card link's navigation state, which the test moves on and the mark re-renders from. */
const linkStatus = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    pending: false,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify() {
      listeners.forEach((listener) => listener());
    },
  };
});

vi.mock("next/link", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/link")>()),
  useLinkStatus: () => ({
    pending: useSyncExternalStore(linkStatus.subscribe, () => linkStatus.pending),
  }),
}));

function setPending(pending: boolean) {
  linkStatus.pending = pending;
  act(() => linkStatus.notify());
}

function openingMark(): HTMLElement | null {
  return document.querySelector("[data-card-opening]");
}

/** The mark is in the page but hidden until the quiet time has passed. */
function shownMark(): HTMLElement | null {
  return document.querySelector("[data-card-opening][data-shown]");
}

describe("061E U4.5: the card's opening mark", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    linkStatus.pending = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows nothing while the card is at rest", () => {
    renderInApp(<CardOpening />);
    act(() => vi.advanceTimersByTime(1000));
    expect(openingMark()).toBeNull();
  });

  it.each([
    ["en", "Opening…"],
    ["he", "נפתח…"],
  ] as const)("%s: a slow open shows the localized mark after the quiet time, well inside 200ms", (locale, text) => {
    linkStatus.pending = true;
    renderInApp(<CardOpening />, { locale });
    act(() => vi.advanceTimersByTime(OPENING_QUIET_MS - 1));
    expect(shownMark()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText(text)).toBe(shownMark());
    expect(OPENING_QUIET_MS).toBeLessThan(200);
  });

  // A phone renders the arriving car page ahead of any state update the timer could make, so
  // the mark is in place from the press and only its reveal waits.
  it("is placed with the pending state and revealed without another render", () => {
    linkStatus.pending = true;
    renderInApp(<CardOpening />);
    const placed = openingMark();
    expect(placed).not.toBeNull();
    expect(placed!.className).toContain("not-data-shown:invisible");
    act(() => vi.advanceTimersByTime(OPENING_QUIET_MS));
    expect(shownMark()).toBe(placed);
  });

  it("a fast open that settles inside the quiet time never shows the mark", () => {
    linkStatus.pending = true;
    renderInApp(<CardOpening />);
    act(() => vi.advanceTimersByTime(OPENING_QUIET_MS - 20));
    setPending(false);
    act(() => vi.advanceTimersByTime(1000));
    expect(openingMark()).toBeNull();
  });

  it("clears when the open ends, and a later open waits the quiet time again", () => {
    linkStatus.pending = true;
    renderInApp(<CardOpening />);
    act(() => vi.advanceTimersByTime(OPENING_QUIET_MS));
    expect(shownMark()).not.toBeNull();
    // Arrived, failed, replaced by another navigation or Back: the link is no longer pending.
    setPending(false);
    expect(openingMark()).toBeNull();
    setPending(true);
    expect(shownMark()).toBeNull();
    act(() => vi.advanceTimersByTime(OPENING_QUIET_MS));
    expect(shownMark()).not.toBeNull();
  });
});
