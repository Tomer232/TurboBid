import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SearchTurn } from "@/lib/conversation";
import { renderInApp } from "../../../test/render";
import { TurnReply } from "./TurnReply";

function searchTurn(changes: Partial<SearchTurn>): SearchTurn {
  return {
    kind: "search", id: "turn-1", text: "automatic up to 80k", status: "found",
    searchText: "automatic up to 80k", previousMatch: null, filters: null, count: null,
    ...changes,
  };
}

function agentAnswer(): HTMLElement {
  return document.querySelector<HTMLElement>("[data-agent-answer]")!;
}

describe("061E G-12, G-13: a search turn in the split conversation", () => {
  it.each([
    ["en", "Understood as", /^Up to ₪80,000$/, "Found 2 live cars"],
    ["he", "כך הבנו את הבקשה", /^עד\s\u200f80,000\s\u200f₪$/, "נמצאו 2 רכבים פעילים"],
  ] as const)("%s: the lilac answer holds what it understood, as chips, and how many cars it found", (locale, label, price, found) => {
    renderInApp(
      <TurnReply
        turn={searchTurn({ filters: { max_price: 80_000 }, criteria: [{ key: "fun", label: "Fun to drive" }], count: 2 })}
        onRestore={vi.fn()}
      />,
      { locale },
    );
    expect(agentAnswer()).toHaveClass("bg-agent");
    const chips = within(agentAnswer()).getByRole("list", { name: label });
    const [priceChip, criterionChip, ...rest] = within(chips).getAllByRole("listitem").map((chip) => chip.textContent);
    expect(priceChip).toMatch(price);
    expect(criterionChip).toBe("Fun to drive");
    expect(rest).toEqual([]);
    // Read-only: the results page owns removing a filter.
    expect(within(chips).queryByRole("button")).toBeNull();
    expect(agentAnswer()).toHaveTextContent(found);
  });

  it("a question back sits in the same block with its choices, and claims no count", async () => {
    const onRestore = vi.fn();
    renderInApp(
      <TurnReply
        turn={searchTurn({
          count: 0,
          clarification: { question: "What is your budget?", choices: [{ label: "Up to ₪60,000", text: "up to 60k" }] },
        })}
        onRestore={onRestore}
      />,
    );
    expect(agentAnswer()).toHaveTextContent("What is your budget?");
    expect(agentAnswer()).not.toHaveTextContent("No live car matches");
    expect(within(agentAnswer()).queryByRole("list")).toBeNull();
    await userEvent.click(within(agentAnswer()).getByRole("button", { name: "Up to ₪60,000" }));
    expect(onRestore).toHaveBeenCalledWith({ label: "Up to ₪60,000", text: "up to 60k", previousMatch: null });
  });

  it("pending and failed turns show their plain line, with no answer block", () => {
    const { unmount } = renderInApp(<TurnReply turn={searchTurn({ status: "pending" })} onRestore={vi.fn()} />);
    expect(agentAnswer()).toBeNull();
    unmount();
    renderInApp(<TurnReply turn={searchTurn({ status: "failed" })} onRestore={vi.fn()} />);
    expect(agentAnswer()).toBeNull();
    expect(screen.getByText("This search didn't go through.")).toBeVisible();
  });
});
