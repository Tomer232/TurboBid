import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SellTurnOut } from "@/lib/api/types";
import { NEVER_TESTED_PLATE, PLATES, plateLookup } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { SellChat } from "./SellChat";
import { useSellChat } from "./useSellChat";

const PLATE_ONLY: SellTurnOut = { draft: {}, car: null, listing: null, missing: ["plate"], problems: [], ready: false };

const PLATE_REQUIRED_FIRST = {
  en: "The plate number comes first. The other details are asked once the car is found.",
  he: "צריך קודם את מספר הרכב. את שאר הפרטים נשאל אחרי שנמצא את הרכב.",
} as const;

/** The sell view with its real conversation, and a button that sends one message. */
function SellChatWithMessage({ text }: { text: string }) {
  const chat = useSellChat();
  return (
    <>
      <button type="button" onClick={() => void chat.sendMessage(text)}>
        send
      </button>
      <SellChat chat={chat} onBack={vi.fn()} onProblem={vi.fn()} />
    </>
  );
}

// jsdom lays nothing out and has no scrolling; the browser test measures the clearance.
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

async function takeTurn(answer: SellTurnOut, locale: "en" | "he" = "en") {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, answer));
  renderInApp(<SellChatWithMessage text="120000 km" />, { locale, user: { id: "u-1", display_name: "Noa", locale } });
  await userEvent.click(screen.getByRole("button", { name: "send" }));
  return screen.findByRole("log");
}

describe("spec 055 PF-5: until the plate is valid the chat asks for the plate only", () => {
  it("AC-7: missing == ['plate'] asks for the plate, with no duration buttons and no reserve", async () => {
    const log = await takeTurn(PLATE_ONLY);

    expect(await screen.findByText("Still needed: the plate number.")).toBeInTheDocument();
    expect(log).not.toHaveTextContent("reserve price");
    expect(screen.queryByRole("group", { name: "Auction length" })).toBeNull();
  });

  it.each(["en", "he"] as const)("AC-7: plate_required_first shows its sentence in %s", async (locale) => {
    await takeTurn({ ...PLATE_ONLY, problems: [{ field: "plate", code: "plate_required_first" }] }, locale);

    expect(await screen.findByRole("alert")).toHaveTextContent(PLATE_REQUIRED_FIRST[locale]);
  });
});

/** The chat's answer once the seller's plate finds a car, with the lookup's model comparison. */
function carFound(plate: string): SellTurnOut {
  const { car, model_stats } = plateLookup(plate);
  return { draft: { plate }, car, model_stats, listing: null, missing: ["mileage"], problems: [], ready: false };
}

describe("spec 060 RI-5: the model's registry comparison in the sell chat", () => {
  it("AC4: follows the car the chat found, once, without its own request", async () => {
    const log = await takeTurn(carFound(PLATES.ok));

    const panel = await screen.findByRole("region", { name: "About the 2019 Mazda 3 in Israel" });
    expect(log).toContainElement(panel);
    expect(panel).toHaveTextContent("Median 87,250 km");
    expect(globalThis.fetch).toHaveBeenCalledOnce();

    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, carFound(PLATES.ok)));
    await userEvent.click(screen.getByRole("button", { name: "send" }));
    await waitFor(() => expect(screen.getAllByText("Still needed: the current mileage in km.")).toHaveLength(2));
    expect(screen.getAllByTestId("model-stats")).toHaveLength(1);
  });

  it("AC2, AC4: a young model shows the coverage reason in Hebrew", async () => {
    await takeTurn(carFound(NEVER_TESTED_PLATE), "he");

    const panel = await screen.findByTestId("model-stats");
    expect(panel).toHaveTextContent("8 מתוך 239");
    expect(panel).not.toHaveTextContent("ק״מ");
  });

  it("RI-5: no panel when the answer has no comparison", async () => {
    await takeTurn({ ...carFound(PLATES.ok), model_stats: null });

    expect(await screen.findByText("Found in the Ministry of Transport registry.")).toBeInTheDocument();
    expect(screen.queryByTestId("model-stats")).not.toBeInTheDocument();
  });
});

describe("061F U5.4a: the next question comes into view clear of the composer", () => {
  it("each new line of the log brings the end of the conversation into view", async () => {
    await takeTurn(PLATE_ONLY);
    await screen.findByText(/Still needed: the plate number/);
    const reveals = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
    // The end marker is what comes into view, and it adds no scroll margin of its own: the
    // page's scroll padding for the chat dock is the one allowance under it.
    const endMarker = reveals.at(-1)!;
    expect(endMarker).toHaveAttribute("aria-hidden", "true");
    expect(endMarker.parentElement?.lastElementChild).toBe(endMarker);
    expect(endMarker.className).not.toMatch(/\bscroll-m/);
    expect(Element.prototype.scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest" });
  });
});
