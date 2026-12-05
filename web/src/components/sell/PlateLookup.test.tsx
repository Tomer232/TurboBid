import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LookupOutcome } from "@/lib/api/types";
import { PLATES, plateLookup } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { LOOKUP_DELAY_MS, PlateLookup } from "./PlateLookup";

function stubRegistry() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const plate = decodeURIComponent(String(input).split("/").pop()!);
    return jsonResponse(200, plateLookup(plate));
  });
}

function renderLookup(locale: "en" | "he" = "en") {
  const onListable = vi.fn();
  renderInApp(<PlateLookup onListable={onListable} />, { locale });
  return onListable;
}

function typePlate(text: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
}

/** Waits out the pause after typing, then lets the stubbed registry answer. */
const pauseTyping = () => act(() => vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("plate lookup (W-3, L-2)", () => {
  it("AC-19: a plate typed with dashes and spaces is looked up once its digits are complete", async () => {
    const fetchMock = stubRegistry();
    renderLookup();

    typePlate("12-345");
    await pauseTyping();
    expect(fetchMock).not.toHaveBeenCalled();

    typePlate("12-345 67");
    typePlate("12-345 678");
    await pauseTyping();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/listing/registry/plates/12345678");
  });

  it.each(["123-45", "123456789", "12a4567"])(
    "AC-19: %s is refused with invalid_plate before any request",
    async (typed) => {
      const fetchMock = stubRegistry();
      renderLookup();
      typePlate(typed);
      await pauseTyping();
      fireEvent.click(screen.getByRole("button", { name: "Look up" }));
      expect(screen.getByRole("alert")).toHaveTextContent("A plate number has 7 or 8 digits.");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("AC-20: ok shows the registry's car card in the page's language and lets the seller go on", async () => {
    stubRegistry();
    const onListable = renderLookup();
    typePlate(PLATES.ok);
    await pauseTyping();

    expect(screen.getByRole("status")).toHaveTextContent("Found in the Ministry of Transport registry.");
    const card = screen.getByRole("region", { name: "From the registry" });
    for (const text of ["Mazda Mazda 3", "2019", "Petrol", "Automatic", "לבן", "Registry data as of 1 Dec 2026"]) {
      expect(card).toHaveTextContent(text);
    }
    expect(screen.getByText("לבן")).toHaveAttribute("dir", "auto");
    expect(onListable).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "ok" }));
  });

  it("AC-20: in Hebrew the card names the car in Hebrew", async () => {
    stubRegistry();
    renderLookup("he");
    typePlate(PLATES.ok);
    await pauseTyping();
    expect(screen.getByRole("region", { name: "ממאגר משרד התחבורה" })).toHaveTextContent("מאזדה מאזדה 3");
  });

  it("AC-20: ok_personal_import shows the plate and status only, and lets the seller go on", async () => {
    stubRegistry();
    const onListable = renderLookup();
    typePlate(PLATES.ok_personal_import);
    await pauseTyping();

    expect(screen.getByRole("status")).toHaveTextContent(`Plate ${PLATES.ok_personal_import} is a personal import.`);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(onListable).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "ok_personal_import" }));
  });

  it.each([
    ["vehicle_class_not_supported", "TurboBid lists private cars only."],
    ["vehicle_inactive", "off the road"],
    ["vehicle_cancelled", "permanently cancelled"],
    ["plate_not_found", "is not in the Ministry of Transport registry"],
  ] as [LookupOutcome, string][])("AC-20: %s has its own sentence and stops the form", async (outcome, sentence) => {
    stubRegistry();
    const onListable = renderLookup();
    typePlate(PLATES[outcome]);
    await pauseTyping();

    expect(screen.getByRole("alert")).toHaveTextContent(sentence);
    expect(onListable).not.toHaveBeenCalledWith(expect.objectContaining({ outcome }));
    expect(onListable).toHaveBeenLastCalledWith(null);
  });
});
