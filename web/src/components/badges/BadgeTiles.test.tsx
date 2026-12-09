import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BadgeOut, ListingDetailOut } from "@/lib/api/types";
import en from "../../../messages/ui/en.json";
import { liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { BadgeTiles } from "./BadgeTiles";

const listing: ListingDetailOut = liveListing(Date.parse("2026-12-04T10:00:00Z"));
const notice = en.badges.not_checked;

function renderTiles(locale: "en" | "he", badges: BadgeOut[] = listing.badges) {
  return renderInApp(<BadgeTiles badges={badges} documents={listing.documents} facts={listing.facts} />, { locale });
}

function tiles(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-badge]")];
}

function tile(badge: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-badge="${badge}"]`)!;
}

describe("the shield tiles (CP-4, CP-5)", () => {
  it("AC-20: three tiles, identity, history, condition, each with its colour's shield and headline", () => {
    renderTiles("en");
    expect(tiles().map((element) => element.dataset.badge)).toEqual(["identity", "history", "condition"]);
    expect(tiles().map((element) => element.querySelector("[data-shield]")!.getAttribute("data-shield"))).toEqual([
      "green",
      "yellow",
      "red",
    ]);
    expect(tile("identity")).toHaveTextContent("Identity verified");
    expect(tile("history")).toHaveTextContent("History partial");
    expect(tile("condition")).toHaveTextContent("Condition flagged");
  });

  it("AC-20: each tile shows the first reason of its badge, from the catalogue", () => {
    renderTiles("en");
    expect(tile("history")).toHaveTextContent("First used as leasing, rental, driving school or fleet car");
    expect(tile("history")).not.toHaveTextContent("Partial damage claims");
  });

  it("AC-20: the headlines in Hebrew", () => {
    renderTiles("he");
    expect(tiles().map((element) => element.querySelector("span > span")!.textContent)).toEqual([
      "הזהות אומתה",
      "היסטוריה חלקית",
      "נמצאה בעיה במצב הרכב",
    ]);
  });

  it.each(["mixed colours", "all grey"] as const)("C-14: shows one notice directly after the tiles with %s", (colours) => {
    const badges = colours === "all grey"
      ? listing.badges.map((badge): BadgeOut => ({ ...badge, colour: "grey" }))
      : listing.badges;
    renderTiles("en", badges);

    const message = screen.getByText(notice);
    expect(message).toBeVisible();
    expect(message.previousElementSibling).toBe(screen.getByRole("list"));
  });

  it("C-14: leaves out the notice when checks have not run", () => {
    renderTiles("en", []);
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });

  it("AC-20: a listing with no badges shows three grey tiles with nothing to open", () => {
    renderTiles("en", []);
    expect(tiles().map((element) => element.dataset.colour)).toEqual(["grey", "grey", "grey"]);
    expect(tiles().map((element) => element.textContent)).toEqual([
      "Identity not checked",
      "History not checked",
      "Condition not checked",
    ]);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the reasons panel (CP-6)", () => {
  it("AC-21: a tile opens its panel and sets aria-expanded; another tile closes the first", async () => {
    renderTiles("en");
    const history = screen.getByRole("button", { name: /History partial/ });
    const condition = screen.getByRole("button", { name: /Condition flagged/ });
    const historyPanel = document.getElementById(history.getAttribute("aria-controls")!)!;
    const conditionPanel = document.getElementById(condition.getAttribute("aria-controls")!)!;
    expect(historyPanel).not.toBeVisible();

    await act(async () => fireEvent.click(history));
    expect(history).toHaveAttribute("aria-expanded", "true");
    expect(historyPanel).toBeVisible();
    expect(historyPanel).toHaveTextContent("Partial damage claims");
    expect(historyPanel).toHaveTextContent("Insurance claims report, page 2");
    expect(historyPanel).toHaveTextContent("Based on 2 of 2 documents");

    await act(async () => fireEvent.click(condition));
    expect(history).toHaveAttribute("aria-expanded", "false");
    expect(historyPanel).not.toBeVisible();
    expect(condition).toHaveAttribute("aria-expanded", "true");
    expect(conditionPanel).toHaveTextContent("Missing: Garage invoice");
  });

  it("CP-6: activating the open tile again closes its panel", async () => {
    renderTiles("en");
    const identity = screen.getByRole("button", { name: /Identity verified/ });
    await act(async () => fireEvent.click(identity));
    await act(async () => fireEvent.click(identity));
    expect(identity).toHaveAttribute("aria-expanded", "false");
  });
});
