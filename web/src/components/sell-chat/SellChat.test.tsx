import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SellTurnOut } from "@/lib/api/types";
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
