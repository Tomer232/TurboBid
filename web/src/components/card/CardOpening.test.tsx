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

/** The browser's animation of each mark, as the jsdom stand-in for Element.animate saw it. */
interface Hold {
  mark: Element;
  keyframes: Keyframe[] | PropertyIndexedKeyframes | null;
  options: KeyframeAnimationOptions;
  cancelled: boolean;
}
let holds: Hold[] = [];

describe("061E U4.5: the card's opening mark", () => {
  beforeEach(() => {
    linkStatus.pending = false;
    holds = [];
    Element.prototype.animate = function (this: Element, keyframes, options) {
      const hold: Hold = { mark: this, keyframes, options: options as KeyframeAnimationOptions, cancelled: false };
      holds.push(hold);
      const animation: Pick<Animation, "cancel"> = { cancel: () => void (hold.cancelled = true) };
      return animation as Animation;
    };
  });

  afterEach(() => {
    delete (Element.prototype as Partial<Element>).animate;
  });

  it("shows nothing while the card is at rest", () => {
    renderInApp(<CardOpening />);
    expect(openingMark()).toBeNull();
    expect(holds).toHaveLength(0);
  });

  it.each([
    ["en", "Opening…"],
    ["he", "נפתח…"],
  ] as const)("%s: a pending open places the localized mark", (locale, text) => {
    linkStatus.pending = true;
    renderInApp(<CardOpening />, { locale });
    expect(screen.getByText(text)).toBe(openingMark());
  });

  // A slow phone is busy parsing the arriving car page when the quiet time ends, so the reveal
  // runs on the compositor: transparent for the whole quiet time, then shown in one step.
  it("is placed with the pending state and held transparent for the quiet time by the compositor", () => {
    linkStatus.pending = true;
    renderInApp(<CardOpening />);
    expect(holds).toHaveLength(1);
    expect(holds[0].mark).toBe(openingMark());
    expect(holds[0].keyframes).toEqual({ opacity: [0, 1] });
    expect(holds[0].options).toEqual({ duration: OPENING_QUIET_MS, easing: "step-end" });
    expect(OPENING_QUIET_MS).toBeLessThan(200);
  });

  it("a fast open that settles inside the quiet time removes the mark and its hold", () => {
    linkStatus.pending = true;
    renderInApp(<CardOpening />);
    setPending(false);
    expect(openingMark()).toBeNull();
    expect(holds[0].cancelled).toBe(true);
  });

  it("clears when the open ends, and a later open waits the quiet time again", () => {
    linkStatus.pending = true;
    renderInApp(<CardOpening />);
    // Arrived, failed, replaced by another navigation or Back: the link is no longer pending.
    setPending(false);
    expect(openingMark()).toBeNull();
    setPending(true);
    expect(holds).toHaveLength(2);
    expect(holds[1].mark).toBe(openingMark());
    expect(holds[1].cancelled).toBe(false);
  });
});
