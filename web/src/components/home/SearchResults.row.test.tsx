import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import { findAnswer } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { SearchResults } from "./SearchResults";

// The watch offer's own states are covered in WatchControls.test.tsx; here only its place counts.
vi.mock("@/components/announcements/WatchThisSearch", () => ({
  WatchThisSearch: () => <button type="button">watch offer</button>,
}));

const NOW = Date.parse("2026-12-06T10:00:00Z");

function renderResults(locale: Locale) {
  const onBack = vi.fn();
  renderInApp(
    <SearchResults
      search={{ kind: "found", answer: findAnswer(NOW, locale), matchingText: "family car" }}
      onChoose={vi.fn()}
      onRemoveFilter={vi.fn()}
      onBack={onBack}
      onShowMore={vi.fn()}
    />,
    { locale },
  );
  return onBack;
}

describe.each(["he", "en"] as const)("HM-14 (Tomer, 16 Dec 2026): the results' filter row in %s", (locale) => {
  const find = MESSAGES[locale].find as Record<string, string>;

  it("starts with an icon-only Back button named by find.back that goes back", () => {
    const onBack = renderResults(locale);
    const row = screen.getByTestId("search-row");
    const back = within(row).getAllByRole("button")[0];

    expect(back).toHaveAccessibleName(find.back);
    expect(back).toHaveAttribute("title", find.back);
    expect(back).toHaveTextContent("");
    expect(row.firstElementChild).toBe(back);
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("holds the chips and, at its end, the watch offer", () => {
    renderResults(locale);
    const row = screen.getByTestId("search-row");

    expect(within(row).getByText(find.searched_for)).toBeInTheDocument();
    expect(row.querySelectorAll("[data-filter]").length).toBeGreaterThan(0);
    expect(row.lastElementChild).toBe(within(row).getByRole("button", { name: "watch offer" }));
  });
});
