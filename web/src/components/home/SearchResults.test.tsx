import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FindOut, FindResultOut } from "@/lib/api/types";
import { asCard, endingSoonListing, findAnswer } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { HomeSearch } from "./HomeSearch";

// Spec 058: every match, five at first and the rest behind one button, the best one marked.

const NOW = Date.parse("2026-12-06T10:00:00Z");

/** The nth match, told apart by its id and its "why" line. */
function match(n: number): FindResultOut {
  return { listing: { ...asCard(endingSoonListing(NOW)), id: `car-${n}` }, why: `why ${n}` };
}

function answerOf(results: number, more: number, language: FindOut["language"] = "en"): FindOut {
  const all = Array.from({ length: results + more }, (_, index) => match(index + 1));
  return { ...findAnswer(NOW, language), results: all.slice(0, results), more: all.slice(results) };
}

function stubAnswers(...answers: FindOut[]) {
  const fetch = vi.spyOn(globalThis, "fetch");
  for (const answer of answers) fetch.mockResolvedValueOnce(jsonResponse(200, answer));
  return fetch;
}

async function find(text: string) {
  await userEvent.type(document.querySelector<HTMLInputElement>("#chat-bar input")!, `${text}{Enter}`);
}

/** The cards of the results list, the one named by the results heading. */
function cards(): HTMLElement[] {
  const heading = screen.getByRole("heading", { level: 1 }).textContent ?? "";
  return within(screen.getByRole("list", { name: heading })).getAllByRole("article");
}

function whyLines(): string[] {
  return cards().map((card) => card.querySelector("p[lang]")!.textContent ?? "");
}

const TOP_MATCH = { en: "Top match", he: "ההתאמה הטובה ביותר" };
const SHOW_MORE = { en: /Show 3 more matches/, he: /הצגת 3 רכבים מתאימים נוספים/ };

describe("spec 058: every match, and the top one marked", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("AC-4 (SA-5, SA-6): the heading counts all 8, five cards show, and the button names 3", async () => {
    stubAnswers(answerOf(5, 3));
    renderInApp(<HomeSearch>browse</HomeSearch>);
    await find("family car");

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("8 matching live cars returned, best first");
    expect(cards()).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Show 3 more matches" })).toBeInTheDocument();
  });

  it("AC-4 (SA-6): with `more` empty there is no button", async () => {
    stubAnswers(answerOf(5, 0));
    renderInApp(<HomeSearch>browse</HomeSearch>);
    await find("family car");

    expect(cards()).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /more matches/ })).not.toBeInTheDocument();
  });

  it("AC-5 (SA-7): the button shows all 8 in API order, goes away, focuses the sixth card, sends nothing", async () => {
    const fetch = stubAnswers(answerOf(5, 3));
    renderInApp(<HomeSearch>browse</HomeSearch>);
    await find("family car");

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show 3 more matches" })));

    expect(whyLines()).toEqual(["why 1", "why 2", "why 3", "why 4", "why 5", "why 6", "why 7", "why 8"]);
    expect(screen.queryByRole("button", { name: /more matches/ })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(within(cards()[5]).getByRole("link"));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("AC-6 (SA-8): a second search starts again with five cards and the button", async () => {
    stubAnswers(answerOf(5, 3), answerOf(5, 3));
    renderInApp(<HomeSearch>browse</HomeSearch>);
    await find("family car");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Show 3 more matches" })));
    expect(cards()).toHaveLength(8);

    await find("hatchback");

    expect(cards()).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Show 3 more matches" })).toBeInTheDocument();
  });

  it.each(["en", "he"] as const)(
    "AC-7, AC-8 (SA-9, SA-10, SA-11): only the first card is the top match, before and after more, in %s",
    async (locale) => {
      stubAnswers(answerOf(5, 3, locale));
      renderInApp(<HomeSearch>browse</HomeSearch>, { locale });
      await find(locale === "en" ? "family car" : "רכב משפחתי");

      const marked = () => cards().filter((card) => within(card).queryByText(TOP_MATCH[locale]));
      expect(marked()).toEqual([cards()[0]]);
      const frame = cards()[0].querySelector('[data-slot="card"]');
      expect(frame).toHaveClass("border-top-pick", "shadow-top-pick");
      expect(cards()[1].querySelector('[data-slot="card"]')).not.toHaveClass("border-top-pick");

      await act(async () => fireEvent.click(screen.getByRole("button", { name: SHOW_MORE[locale] })));
      expect(marked()).toEqual([cards()[0]]);
    },
  );

  it.each([
    ["en", "Show 1 more match"],
    ["he", "הצגת רכב מתאים נוסף"],
  ] as const)("SA-6: with exactly one extra car the button is singular, in %s", async (locale, name) => {
    stubAnswers(answerOf(5, 1, locale));
    renderInApp(<HomeSearch>browse</HomeSearch>, { locale });
    await find(locale === "en" ? "family car" : "רכב משפחתי");

    await act(async () => fireEvent.click(screen.getByRole("button", { name })));
    expect(cards()).toHaveLength(6);
  });

  it.each(["en", "he"] as const)("AC-7 (SA-9): one result carries no top-match mark, in %s", async (locale) => {
    stubAnswers(answerOf(1, 0, locale));
    renderInApp(<HomeSearch>browse</HomeSearch>, { locale });
    await find(locale === "en" ? "family car" : "רכב משפחתי");

    expect(cards()).toHaveLength(1);
    expect(screen.queryByText(TOP_MATCH[locale])).not.toBeInTheDocument();
    expect(cards()[0].querySelector('[data-slot="card"]')).not.toHaveClass("shadow-top-pick");
  });
});
