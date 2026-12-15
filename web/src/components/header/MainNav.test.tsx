import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ConversationProvider } from "@/components/conversation/ConversationProvider";
import { ConversationShell } from "@/components/conversation/ConversationShell";
import { HomeSearch } from "@/components/home/HomeSearch";
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { UserOut } from "@/lib/api/types";
import { findAnswer, USERS } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { HomeLink } from "./HomeLink";
import { MainNav } from "./MainNav";

// 061F U5.4a, audit G-7: the sell chat opens at the auctions' own address; while it is open
// neither auction link is current, and the right one comes back however the chat ends.

const address = vi.hoisted(() => ({ pathname: "/en", search: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => address.pathname,
  useSearchParams: () => new URLSearchParams(address.search),
  useParams: () => ({}),
  redirect: vi.fn(),
  notFound: vi.fn(),
  permanentRedirect: vi.fn(),
}));

const NOW = Date.parse("2026-12-06T10:00:00Z");
const BROWSING = "the browsing view";
const LOGO = "TurboBid";
const [SELLER] = USERS as UserOut[];
const LOCALES = ["en", "he"] as const;
const VIEWPORTS = ["desktop", "phone"] as const;
type Viewport = (typeof VIEWPORTS)[number];

function header(locale: Locale): Record<string, string> {
  return MESSAGES[locale].header as Record<string, string>;
}

function backLabel(locale: Locale): string {
  return (MESSAGES[locale].find as Record<string, string>).back;
}

/** The header and the home page, which `leave home` unmounts without changing the address. */
function App() {
  const [home, setHome] = useState(true);
  return (
    <ConversationProvider>
      <HomeLink className="">{LOGO}</HomeLink>
      <MainNav />
      <button type="button" onClick={() => setHome(!home)}>
        {home ? "leave home" : "open home"}
      </button>
      <ConversationShell>
        {home && (
          <HomeSearch>
            <p>{BROWSING}</p>
          </HomeSearch>
        )}
      </ConversationShell>
    </ConversationProvider>
  );
}

function renderApp(locale: Locale) {
  address.pathname = `/${locale}`;
  return renderInApp(<App />, { locale, user: SELLER });
}

/** The names of the site links marked current. On a phone the links sit behind the menu
 * button, so the menu opens first; jsdom applies no media query, so both see the same nav. */
async function currentLinks(locale: Locale, viewport: Viewport): Promise<string[]> {
  if (viewport === "phone") {
    const menu = screen.getByRole("button", { name: header(locale).menu });
    if (menu.getAttribute("aria-expanded") !== "true") await userEvent.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
  }
  const nav = screen.getByRole("navigation", { name: header(locale).main_label });
  const links = within(nav).getAllByRole("link");
  expect(links.map((link) => link.textContent)).toEqual([
    header(locale).auctions,
    header(locale).sell,
    header(locale).closed,
  ]);
  return links.filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent ?? "");
}

/** Typed words the find service reads as selling; the sell chat's own reply never comes. */
async function startSelling() {
  fetch.mockResolvedValueOnce(jsonResponse(200, { ...findAnswer(NOW, "en"), intent: "sell" }));
  fetch.mockReturnValueOnce(new Promise<Response>(() => {}));
  await userEvent.type(document.querySelector<HTMLInputElement>("#chat-bar input")!, "I want to sell my car{Enter}");
  expect(screen.queryByText(BROWSING)).toBeNull();
}

function clickLogo() {
  // jsdom cannot navigate; the window hears the click after React has.
  window.addEventListener("click", (event) => event.preventDefault(), { once: true });
  fireEvent.click(screen.getByRole("link", { name: LOGO }));
}

let fetch: MockInstance<typeof globalThis.fetch>;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("scrollTo", vi.fn());
  Element.prototype.scrollIntoView = vi.fn();
  address.search = "";
  fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, findAnswer(NOW, "en")));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(LOCALES)("the site links while selling, in %s", (locale) => {
  describe.each(VIEWPORTS)("on %s", (viewport) => {
    it("mark no auction link while the sell chat is open, and Auctions again after Back", async () => {
      renderApp(locale);
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).auctions]);

      await startSelling();
      expect(await currentLinks(locale, viewport)).toEqual([]);

      await userEvent.click(screen.getByRole("button", { name: backLabel(locale) }));
      expect(screen.getByText(BROWSING)).toBeVisible();
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).auctions]);
    });

    it("bring Closed auctions back when the sell chat ends on the closed view", async () => {
      address.search = "status=closed";
      renderApp(locale);
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).closed]);

      await startSelling();
      expect(await currentLinks(locale, viewport)).toEqual([]);

      await userEvent.click(screen.getByRole("button", { name: backLabel(locale) }));
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).closed]);
    });

    it("mark Auctions again after the logo resets the home page", async () => {
      renderApp(locale);
      await startSelling();

      clickLogo();

      expect(screen.getByText(BROWSING)).toBeVisible();
      expect(await currentLinks(locale, viewport)).toEqual([header(locale).auctions]);
    });
  });

  it("clear the mark while the home page is unmounted, and set it again when the same visit's sell chat comes back", async () => {
    renderApp(locale);
    await startSelling();

    await userEvent.click(screen.getByRole("button", { name: "leave home" }));
    expect(await currentLinks(locale, "desktop")).toEqual([header(locale).auctions]);

    // At the same address the visit goes on, as across a language switch, and so does selling.
    await userEvent.click(screen.getByRole("button", { name: "open home" }));
    expect(screen.queryByText(BROWSING)).toBeNull();
    expect(await currentLinks(locale, "desktop")).toEqual([]);
  });

  it("mark nothing on a car's page after leaving the sell chat, and Auctions on coming home", async () => {
    renderApp(locale);
    await startSelling();

    address.pathname = `/${locale}/listings/abc`;
    await userEvent.click(screen.getByRole("button", { name: "leave home" }));
    expect(await currentLinks(locale, "desktop")).toEqual([]);

    address.pathname = `/${locale}`;
    await userEvent.click(screen.getByRole("button", { name: "open home" }));
    expect(await currentLinks(locale, "desktop")).toEqual([header(locale).auctions]);
  });
});
