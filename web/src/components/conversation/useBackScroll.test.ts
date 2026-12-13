import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Search } from "@/lib/conversation";
import { findAnswer } from "../../../test/fixtures.mjs";
import { useBackScroll } from "./useBackScroll";

// 059A HR-2: the window's place on Back, as the hook decides it on a phone.

const NOW = Date.parse("2026-12-06T10:00:00Z");
const RESULTS = "/en";
const CAR = "/en/listings/listing-a";

function found(): Search {
  return { kind: "found", answer: findAnswer(NOW, "en"), matchingText: "sports car" };
}

interface Props {
  pathname: string;
  activeView: number;
  search: Search | null;
}

function renderBackScroll(initial: Props) {
  const column = { current: null };
  return renderHook((props: Props) => useBackScroll(column, "window", props.pathname, props.activeView, props.search), {
    initialProps: initial,
  });
}

function scrollWindowTo(top: number) {
  Object.defineProperty(window, "scrollY", { value: top, configurable: true });
  window.dispatchEvent(new Event("scroll"));
}

function open(address: string) {
  window.history.pushState(null, "", address);
}

/** What Back does before Next shows the earlier page. */
function goBackTo(address: string) {
  window.history.replaceState(null, "", address);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

beforeEach(() => {
  window.history.replaceState(null, "", RESULTS);
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("059A HR-2: Back and the window's place", () => {
  it("brings back the results' place, and leaves a new car's top to Next", () => {
    const search = found();
    const { rerender } = renderBackScroll({ pathname: RESULTS, activeView: 0, search });
    scrollWindowTo(700);
    open(CAR);
    rerender({ pathname: CAR, activeView: 0, search });
    expect(window.scrollTo).not.toHaveBeenCalled();

    goBackTo(RESULTS);
    rerender({ pathname: RESULTS, activeView: 0, search });
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 700 });
  });

  it("starts at the top when the logo cleared the view since", () => {
    const search = found();
    const { rerender } = renderBackScroll({ pathname: RESULTS, activeView: 0, search });
    scrollWindowTo(700);
    open(CAR);
    rerender({ pathname: CAR, activeView: 1, search: null });

    goBackTo(RESULTS);
    rerender({ pathname: RESULTS, activeView: 1, search: null });
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0 });
  });

  it("starts at the top when other results have replaced the ones scrolled", () => {
    const { rerender } = renderBackScroll({ pathname: RESULTS, activeView: 0, search: found() });
    scrollWindowTo(700);
    open(CAR);
    const unrelated = found();
    rerender({ pathname: CAR, activeView: 0, search: unrelated });

    goBackTo(RESULTS);
    rerender({ pathname: RESULTS, activeView: 0, search: unrelated });
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0 });
  });

  it("forgets every place with the conversation, as on another account, and turns the browser's off meanwhile", () => {
    const search = found();
    const browserSetting = window.history.scrollRestoration;
    const first = renderBackScroll({ pathname: RESULTS, activeView: 0, search });
    expect(window.history.scrollRestoration).toBe("manual");
    scrollWindowTo(700);
    open(CAR);
    first.unmount();
    expect(window.history.scrollRestoration).toBe(browserSetting);

    const second = renderBackScroll({ pathname: CAR, activeView: 0, search: null });
    goBackTo(RESULTS);
    second.rerender({ pathname: RESULTS, activeView: 0, search: null });
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0 });
  });
});
