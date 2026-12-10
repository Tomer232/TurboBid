import { within } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { renderToReadableStream } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES } from "@/i18n/messages";
import { fetchListings } from "@/lib/api/listing-server";
import HomePage from "./page";

vi.mock("next-intl/server", () => ({
  getTranslations: async () => createTranslator({ locale: "en", messages: MESSAGES.en, namespace: "browse" }),
  setRequestLocale: vi.fn(),
}));
vi.mock("@/lib/api/listing-server");

it("Spec 039 PF-1: on the empty floor, Browse auctions points to the empty notice", async () => {
  vi.mocked(fetchListings).mockResolvedValue({ items: [], page: 1, page_size: 5, total: 0 });
  const page = await HomePage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) });
  const stream = await renderToReadableStream(
    <NextIntlClientProvider locale="en" messages={MESSAGES.en} timeZone={TIME_ZONE}>
      <SessionContext.Provider value={{ user: null, setUser: vi.fn() }}>{page}</SessionContext.Provider>
    </NextIntlClientProvider>,
  );
  const container = document.createElement("div");
  container.innerHTML = await new Response(stream).text();

  const browseLink = within(container).getByRole("link", { name: "Browse auctions" });
  expect(browseLink).toHaveAttribute("href", "#all-auctions");
  expect(container.querySelector("#all-auctions")).toHaveTextContent("No live auctions right now.");
});
