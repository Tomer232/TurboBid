import type { Locator, Page } from "@playwright/test";
import { readCatalogue } from "../../scripts/check-catalogues.mjs";

const hebrew = readCatalogue("he") as Record<string, unknown>;

function words(key: string): string {
  const found = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], hebrew);
  if (typeof found !== "string") throw new Error("Missing Hebrew catalogue text for " + key);
  return found;
}

const conversation = (page: Page) => page.getByTestId("conversation");

/** The seller log and preview are siblings, outside the buyer transcript. */
const draftCard = (page: Page) => page.locator("main article:has(h3):has(img[src*='/sell/drafts/'])");

export const ui = {
  chatInput: (page: Page) => page.locator("#chat-bar-input"),
  conversation,
  turns: (page: Page) => conversation(page).locator("li[data-turn]"),
  buy: (page: Page) => page.locator("header").getByRole("link", { name: words("header.buy") }),
  /** 065D: one picker for photos, the licence and the meter. */
  attach: (page: Page) => page.locator("#chat-bar").getByRole("button", { name: words("sell_uploads.add") }),

  // 065B: the price question while the registry answers, and the km question after uploads.
  legacyPricePrompt: (page: Page) => page.getByRole("log").getByText(words("sell_chat.missing_fields.starting_price")),
  pricePrompt: (page: Page) => page.getByRole("log").getByText(words("seller_intake.ask_starting_price"), { exact: true }),
  kmPrompt: (page: Page) => page.getByRole("log").getByText(words("seller_intake.ask_mileage"), { exact: true }),

  // 065E: the editable card, its one publish button, its states and the link to the listing.
  draftCard,
  publish: (page: Page) => draftCard(page).getByRole("button", { name: words("draft_card.publish"), exact: true }),
  photoAttention: (page: Page) => page.getByText(words("draft_card.blocker.photo_attention"), { exact: true }),
  checkingStatus: (page: Page) => page.getByText(words("draft_card.state.checking")),
  liveStatus: (page: Page) => page.getByText(words("draft_card.state.live")),
  openListing: (page: Page, listingId: string) =>
    page.getByRole("link", { name: words("draft_card.open_listing") }).and(page.locator(`a[href$="/listings/${listingId}"]`)),

  // Live cards on home and in results, by their immutable listing ID (065G registers them).
  cards: (page: Page, listingId: string) => page.locator(`main article:has(a[href$="/listings/${listingId}"])`),

  // 065J: the amount question and the inline confirmation.
  bidAmountPrompt: (page: Page) => conversation(page).getByText(words("chat_bid.ask_amount"), { exact: true }),
  bidConfirmation: (page: Page) => page.getByTestId("chat-bid-confirm"),
  bidConfirmedAmount: (page: Page) => page.getByTestId("chat-bid-amount"),
  confirmBid: (confirmation: Locator) => confirmation.getByRole("button", { name: words("auction.confirm"), exact: true }),
  bidPlaced: (page: Page) => page.getByTestId("chat-bid-placed"),
};
