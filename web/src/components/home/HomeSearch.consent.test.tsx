import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { findAnswer } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { HomeSearch } from "./HomeSearch";

const LISTING_ID = "listing-1";
const NOTICE = {
  en: "Files are read by an AI model (Claude on AWS Bedrock). Private details are never shown to buyers.",
  he: "הקבצים נקראים על ידי מודל בינה מלאכותית (Claude ב-AWS Bedrock). פרטים אישיים לעולם לא מוצגים לקונים.",
} as const;

// The sell chat with a draft listing whose documents are ready, so the attach icon takes
// documents (spec 024 SW-14).
vi.mock("@/components/sell-chat/useSellChat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/sell-chat/useSellChat")>()),
  useSellChat: () => ({
    listing: { id: LISTING_ID, status: "draft" },
    documentTarget: LISTING_ID,
    pending: null,
    files: { current: null },
    sendMessage: vi.fn().mockResolvedValue(null),
    sendPhoto: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
  }),
}));
vi.mock("@/components/sell-chat/SellChat", () => ({ SellChat: () => null }));

describe("CN-1 in the sell chat (spec 043 AC-18)", () => {
  it.each(["en", "he"] as const)("shows the notice under the bar once it takes documents, in %s", async (locale) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { ...findAnswer(Date.now(), locale), intent: "sell" }),
    );
    renderInApp(<HomeSearch>browsing</HomeSearch>, {
      locale,
      user: { id: "u-1", display_name: "Noa", locale },
    });
    expect(screen.queryByText(NOTICE[locale])).toBeNull();

    await userEvent.type(document.querySelector<HTMLInputElement>("#chat-bar input")!, "I want to sell my car{Enter}");

    expect(await screen.findByText(NOTICE[locale])).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
