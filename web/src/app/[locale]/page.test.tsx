import { within } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES } from "@/i18n/messages";
import { fetchListings } from "@/lib/api/listing-server";
import type { Locale } from "@/i18n/routing";
import HomePage from "./page";

const rendered = vi.hoisted(() => ({ locale: "en" as "en" | "he" }));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => createTranslator({ locale: rendered.locale, messages: MESSAGES[rendered.locale], namespace: "browse" }),
  setRequestLocale: vi.fn(),
}));
vi.mock("@/lib/api/listing-server");

/** The home page as the server renders it in `locale`, with no live car. */
async function renderEmptyHome(locale: Locale): Promise<HTMLElement> {
  rendered.locale = locale;
  vi.mocked(fetchListings).mockResolvedValue({ items: [], page: 1, page_size: 5, total: 0 });
  const page = await HomePage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) });
  const stream = await renderToReadableStream(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
      <SessionContext.Provider value={{ user: null, setUser: vi.fn() }}>{page}</SessionContext.Provider>
    </NextIntlClientProvider>,
  );
  const container = document.createElement("div");
  container.innerHTML = await new Response(stream).text();
  return container;
}

it("Spec 039 PF-1: on the empty floor, Browse auctions points to the empty notice", async () => {
  const container = await renderEmptyHome("en");

  const browseLink = within(container).getByRole("link", { name: "Browse auctions" });
  expect(browseLink).toHaveAttribute("href", "#all-auctions");
  expect(container.querySelector("#all-auctions")).toHaveTextContent("No live auctions right now.");
});

describe.each(["en", "he"] as const)("065A: closed auctions with no live car, in %s", (locale) => {
  it("keeps the link to closed auctions, now out of the primary navigation", async () => {
    const container = await renderEmptyHome(locale);
    const name = (MESSAGES[locale].header as Record<string, string>).closed;

    expect(within(container).getByRole("link", { name })).toHaveAttribute("href", `/${locale}?status=closed`);
  });
});
